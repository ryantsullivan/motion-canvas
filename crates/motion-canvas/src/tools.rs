//! Claude's tools for clips. [`specs`] has their names, descriptions and input schemas.

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use canvas_engine::home::{everything, everything_schema, wants_everything};
use canvas_engine::kits::Kit;
use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec, doc_key, encode_query};
use clip_model::{
    Clip, MANIFEST, ReadError, SCRIPT, Size, code_file, is_plain_id, narration, unplaced,
};
use serde_json::{Value, json};

use crate::code;
use crate::live::Contents;
use crate::module::{KIND, MotionModule, clip_path, holds_clip, name_problem, project_path};
use crate::store::inside;
use crate::style::Style;
use crate::suggest::{self, with_landing};
use crate::templates;
use crate::text::version;
use crate::{
    bind, captions, check, deck, edits, export, files, film, footage, media, own_colors, parts,
    publish, script, sound, speech, talk,
};

pub(crate) fn shapes() -> Vec<&'static str> {
    Size::SHAPES.iter().map(|(name, ..)| *name).collect()
}

/// A scene's card on the storyboard, as a call gives it.
pub(crate) fn scene_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": { "type": "string", "description": "Lowercase letters, digits and hyphens. Made from the name when missing." },
            "name": { "type": "string" },
            "seconds": { "type": "number", "exclusiveMinimum": 0 },
            "words": { "type": "string", "description": "The point of the scene, in a sentence. What is said aloud is its narration, in set_script." },
            "picture": { "type": "string", "description": "What it shows, in a line." },
            "begins": crate::begins::schema()
        },
        "required": ["name", "seconds"]
    })
}

/// For the tools that can show a clip as a suggestion makes it.
pub(crate) fn suggestion_schema() -> Value {
    json!({ "type": "string", "description": "The id of an open suggestion, to see the scene as it makes it, or `all`." })
}

pub(crate) fn path_schema() -> Value {
    json!({ "type": "string", "description": "The clip's folder, relative to the project, such as `clips/onboarding`." })
}

/// The tools, in the order they are listed.
pub fn specs() -> Vec<ToolSpec> {
    let mut specs = vec![
        ToolSpec::new(
            "list_clips",
            "List the clips in the project, with their titles and lengths, and the link of the page that shows them and the templates to start from. With `everything`, the files of every kind.",
            json!({ "type": "object", "properties": { "everything": everything_schema() } }),
        )
        .read_only(),
        ToolSpec::new(
            "new_clip",
            "Make a clip: a folder with a clip.json. Give the storyboard as `scenes`, in the order they play. A scene is a card until its code is written. Or start from a `template`, a finished clip to rewrite.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "title": { "type": "string" },
                    "claim": { "type": "string", "description": "The one thing the clip says, in a sentence." },
                    "audience": { "type": "string", "description": "Who watches." },
                    "place": { "type": "string", "description": "Where it plays, such as a town hall or a web page." },
                    "seconds": { "type": "number", "exclusiveMinimum": 0, "description": "How long the person wants it to be." },
                    "shape": { "enum": shapes(), "description": "16:9 when missing." },
                    "fps": { "enum": [30, 60], "description": "30 when missing." },
                    "kit": { "type": "string", "description": "The id of the kit to take the look from. The project's own when missing." },
                    "colors": own_colors::schema(),
                    "template": templates::schema(),
                    "scenes": { "type": "array", "items": scene_schema() }
                },
                "required": ["path", "title"]
            }),
        ),
        ToolSpec::new(
            "open_clip",
            "Open a clip in the canvas, and get its link for the person with its outline.",
            json!({ "type": "object", "properties": { "path": path_schema() }, "required": ["path"] }),
        ),
        ToolSpec::new(
            "outline",
            "Read a clip's outline: its scenes with their lengths, start times and narration, which of them have code, the elements that have a track, its other files, and what is wrong. Read this first, and one scene's code only when you need it.",
            json!({ "type": "object", "properties": { "path": path_schema() }, "required": ["path"] }),
        )
        .read_only(),
        ToolSpec::new(
            "read_scene",
            "Read one scene: its code, its elements by id, and its timeline. Only an element whose id is written in the code (`fixed`) can have a track.",
            json!({
                "type": "object",
                "properties": { "path": path_schema(), "scene": { "type": "string", "description": "The scene's id." }, "suggestion": suggestion_schema() },
                "required": ["path", "scene"]
            }),
        )
        .read_only(),
        ToolSpec::new(
            "get_selection",
            "See what the person has in front of them on the canvas: the clip, the scene, the time in it, and the elements or the sound they have picked. Use it when they say \"this\" or \"here\".",
            json!({ "type": "object", "properties": {} }),
        )
        .read_only(),
    ];
    let changes = [
        edits::specs(),
        parts::specs(),
        captions::specs(),
        bind::specs(),
        script::specs(),
        sound::specs(),
        speech::specs(),
    ];
    specs.extend(changes.into_iter().flatten().map(with_landing));
    specs.extend(media::specs());
    specs.extend(suggest::specs());
    specs.extend(talk::specs());
    specs.extend(check::specs());
    specs.extend(film::specs());
    specs.extend(export::specs());
    specs.extend(publish::specs());
    specs.extend(deck::specs());
    specs
}

pub(crate) fn err<T>(message: impl Into<String>) -> Result<T, ToolError> {
    Err(ToolError::new(message))
}

/// Run `work` where it may read the disk.
pub(crate) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, ToolError> {
    tokio::task::spawn_blocking(work).await.map_err(|e| ToolError::new(e.to_string()))
}

impl MotionModule {
    pub(crate) async fn answer(
        &self,
        engine: &Arc<Engine>,
        name: &str,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let specs = specs();
        let spec = specs.iter().find(|spec| spec.name == name);
        if let Some(problem) = spec.and_then(|spec| spec.problem(args)) {
            return err(problem);
        }
        self.landing(args, self.run(engine, name, args)).await
    }

    async fn run(
        &self,
        engine: &Arc<Engine>,
        name: &str,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        match name {
            "list_clips" if wants_everything(args) => Ok(everything(engine).await),
            "list_clips" => {
                let root = self.root.clone();
                let mut out = blocking(move || list(&root)).await?;
                if engine.has_page() {
                    out["link"] = json!(engine.link(""));
                }
                Ok(ToolOutput::json(out))
            }
            "new_clip" => self.new_clip(engine, args).await,
            "open_clip" => {
                let path = clip_path(arg_str(args, "path")?)?;
                self.opened(engine, &path).await
            }
            "outline" => {
                let path = clip_path(arg_str(args, "path")?)?;
                Ok(ToolOutput::json(self.outline(engine, &path).await?))
            }
            "read_scene" => self.read_scene(engine, args).await,
            "get_selection" => Ok(ToolOutput::json(selection(engine))),
            "edit_clip" => self.edit_clip(engine, args).await,
            "set_script" => self.set_script(engine, args).await,
            "write_scene" => self.write_scene(engine, args).await,
            "write_part" => self.write_part(engine, args).await,
            "set_text" => self.set_text(engine, args).await,
            "set_timing" => self.set_timing(engine, args).await,
            "set_captions" => self.set_captions(engine, args).await,
            "import_media" => self.import_media(engine, args).await,
            "bind_data" => self.bind_data(engine, args).await,
            "place_diagram" => self.place_diagram(engine, args).await,
            "check" => self.check(engine, args).await,
            "set_audio" => self.set_audio(engine, args).await,
            "caption_recordings" => self.caption_recordings(engine, args).await,
            "speak_script" => self.speak_script(engine, args).await,
            "resolve_suggestion" => self.resolve_suggestion(engine, args).await,
            "get_feedback" => self.feedback(engine, args).await,
            "await_requests" => self.await_requests(engine, args).await,
            "reply" => self.reply(engine, args).await,
            "resolve" => self.resolve(engine, args).await,
            "look" => self.look(engine, args).await,
            "export" => self.export(engine, args).await,
            "publish" => self.publish(engine, args).await,
            "import_deck" => self.import_deck(engine, args).await,
            _ => err(format!("There is no tool `{name}`.")),
        }
    }

    pub(crate) async fn new_clip(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        self.make_clip(engine, args, None).await
    }

    /// The clip at `path`, when there is nothing in it yet.
    pub(crate) async fn empty_clip(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<Option<Contents>, ToolError> {
        let (store, path) = (self.store.clone(), clip_path(path)?);
        let open = engine.docs.get(&doc_key(KIND, &path));
        blocking(move || store.empty(&path, open.as_ref().map(|live| live.doc()))).await
    }

    /// Refuse colors of its own for a clip that has those of a brand.
    pub(crate) async fn colors_fit(&self, args: &Value, kit: &str) -> Result<(), ToolError> {
        if args[own_colors::FIELD].is_null() {
            return Ok(());
        }
        let (kits, id) = (self.kits.clone(), kit.to_string());
        let kit = blocking(move || kits.for_clip(&id).kit).await?;
        match kit.filter(|kit| !own_colors::fit(Some(kit))) {
            Some(kit) => err(format!(
                "This clip has the colors of the brand kit `{}`. Leave out `colors`.",
                kit.id
            )),
            None => Ok(()),
        }
    }

    /// Make a clip, in the place of the empty one `over` when there is one.
    pub(crate) async fn make_clip(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
        over: Option<Contents>,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let template = arg_opt_str(args, "template").map(String::from);
        if template.is_some() {
            if args["shape"].as_str().is_some_and(|shape| shape != "16:9") {
                return err(
                    "The templates are drawn for 16:9. Leave out `shape`, or start without a template.",
                );
            }
            if args.get("scenes").is_some() {
                return err(
                    "A template brings its own scenes. Leave out `scenes`, and change them with edit_clip and write_scene.",
                );
            }
        }
        let mut clip = clip_of(args)?;
        let instead = over.is_some();
        if let Some(Contents { clip: was, .. }) = over {
            clip = Clip { title: clip.title, ..was };
        }
        if clip.kit.is_empty() {
            let kits = self.kits.clone();
            clip.kit = blocking(move || kits.default_id()).await?;
        }
        self.colors_fit(args, &clip.kit).await?;
        let mut new = Contents::bare(clip);
        if let Some(id) = template {
            let kits = self.kits.clone();
            let from = blocking(move || templates::read(&kits, &id).map(|from| (id, from))).await?;
            let (id, from) = from.map_err(ToolError::new)?;
            let asked = new.clip;
            new = templates::begin(from, &id, &asked.title);
            (new.clip.brief, new.clip.kit, new.clip.fps) = (asked.brief, asked.kit, asked.fps);
            if let Some(colors) = asked.extra.get(own_colors::FIELD) {
                new.clip.extra.insert(own_colors::FIELD.into(), colors.clone());
            }
            if !asked.claim.is_empty() {
                new.clip.claim = asked.claim;
            }
        }
        if let Some(problem) = new.clip.problems().into_iter().next() {
            return err(problem);
        }
        if let Some(problem) = name_problem(&self.root, &path) {
            return err(problem);
        }
        let folder = self.root.join(&path);
        if !inside(&self.root, &folder) {
            return err(format!("`{path}` leads outside the project."));
        }
        let store = self.store.clone();
        // It can still be open after its folder was deleted.
        let open = engine.docs.get(&doc_key(KIND, &path));
        let at = path.clone();
        let made =
            blocking(move || store.make(&at, &new, open.as_ref().map(|live| live.doc()), instead))
                .await?;
        if let Err(e) = made {
            return match e.kind() {
                std::io::ErrorKind::AlreadyExists if !folder.join(MANIFEST).is_file() => {
                    err(format!(
                        "The folder `{path}` holds files that the template would write over. Choose another folder."
                    ))
                }
                std::io::ErrorKind::AlreadyExists => err(format!(
                    "There is a clip at `{path}` already. Open it with open_clip, or choose another folder."
                )),
                _ => err(format!("The clip could not be made: {e}.")),
            };
        }
        self.opened(engine, &path).await
    }

    /// The outline of a clip that is open from here on, with its link when there is a page and what
    /// scenes can take from its kit.
    pub(crate) async fn opened(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<ToolOutput, ToolError> {
        let (mut out, clip, kit) = self.outline_and_kit(engine, path).await?;
        out["look"] = blocking(move || Style::of(&clip, kit.as_ref()).0.names()).await?;
        if engine.has_page() {
            out["link"] =
                json!(engine.link(&format!("doc={}", encode_query(&doc_key(KIND, path)))));
        }
        Ok(ToolOutput::json(out))
    }

    pub(crate) async fn outline(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<Value, ToolError> {
        Ok(self.outline_and_kit(engine, path).await?.0)
    }

    /// The outline, and the theme and kit that the clip is shown with. Finding a kit reads many files,
    /// so whoever needs both asks for them together.
    async fn outline_and_kit(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<(Value, Clip, Option<Kit>), ToolError> {
        let live = self.open(engine, path).await?;
        let contents = self.store.contents(live.doc())?;
        let mut problems = self.store.problems(path);
        let kits = self.kits.clone();
        let clip = contents.clip.clone();
        let id = clip.kit.clone();
        let kit = blocking(move || kits.for_clip(&id)).await?;
        problems.extend(kit.problems);
        problems.extend(speech::problem(&contents.clip, kit.kit.as_ref()));
        let (media, root, folder) = (self.media.clone(), self.root.clone(), self.root.join(path));
        // The compiler reads every scene.
        let mut out = blocking(move || {
            problems.extend(footage::problems(&media, &root, &folder, &contents));
            problems.extend(captions::problems(&contents, None));
            let mut out = outline(&contents, problems);
            let made_up = templates::untouched(&contents);
            for scene in out["scenes"].as_array_mut().into_iter().flatten() {
                let id = scene["id"].as_str().unwrap_or("").to_string();
                if made_up.contains(&templates::Part::Drawing(id)) {
                    scene["asInTemplate"] = json!(true);
                }
            }
            let captions = captions::summary(&contents);
            if captions != json!([]) {
                out["captions"] = captions;
            }
            let items = media.all(&root, &folder);
            if !items.is_empty() {
                out["media"] = json!(items);
            }
            out
        })
        .await?;
        out["path"] = json!(path);
        if let Some(kit) = kit.kit.as_ref().filter(|kit| out["kit"] != json!(kit.id)) {
            out["shownWithKit"] = json!(kit.id);
        }
        Ok((out, clip, kit.kit))
    }

    async fn read_scene(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let id = arg_str(args, "scene")?.to_string();
        let live = self.open(engine, &path).await?;
        let mut contents = self.store.contents(live.doc())?;
        if let Some(suggestion) = arg_opt_str(args, "suggestion") {
            contents = suggest::with(&contents, suggestion)?;
        }
        let Some(scene) = contents.clip.scene(&id) else {
            return edits::no_scene(&contents.clip, &id);
        };
        let mut out = json!({ "scene": scene, "timeline": contents.timelines.get(&id) });
        let script = contents.files.get(SCRIPT);
        if let Some(said) = script.and_then(|script| narration(script, &id)) {
            out["narration"] = json!(said);
        }
        let captions = captions::of_scene(&contents, &id);
        if captions != json!({}) {
            out["captions"] = captions;
        }
        let Some(source) = contents.files.get(&code_file(&id)).cloned() else {
            out["source"] = Value::Null;
            return Ok(ToolOutput::json(out));
        };
        out["source"] = json!(source);
        out["version"] = json!(version(&source));
        let read = blocking(move || (code::elements(&id, &source), code::problem(&id, &source)));
        let (elements, problem) = read.await?;
        out["elements"] = json!(elements.unwrap_or_default());
        if let Some(problem) = problem {
            out["problem"] = json!(problem);
        }
        Ok(ToolOutput::json(out))
    }
}

/// What a page shared last, in any clip that is open.
fn selection(engine: &Arc<Engine>) -> Value {
    let keys = engine.docs.keys();
    let shared = keys.iter().filter_map(|key| {
        let path = key.strip_prefix(KIND)?.strip_prefix(':')?;
        let live = engine.docs.get(key)?;
        let states = live.awareness().iter();
        states
            .filter_map(|(_, state)| {
                let state: Value = serde_json::from_str(state.data.as_deref()?).ok()?;
                let mut selection = state.get("selection")?.clone();
                selection["path"] = json!(path);
                Some(selection)
            })
            .max_by_key(|selection| selection["at"].as_u64())
    });
    match shared.max_by_key(|selection| selection["at"].as_u64()) {
        Some(mut selection) => {
            // When it was shared is of no use to Claude.
            selection.as_object_mut().map(|selection| selection.shift_remove("at"));
            json!({ "selection": selection })
        }
        None => json!({ "selection": null, "why": "No clip is open on the canvas." }),
    }
}

/// The clip that new_clip describes. Its kit is empty when none is named.
fn clip_of(args: &Value) -> Result<Clip, ToolError> {
    let title = arg_str(args, "title")?.trim();
    if title.is_empty() {
        return err("Give the clip a title.");
    }
    let mut clip = Clip::new(title);
    let text = |key: &str| arg_opt_str(args, key).unwrap_or_default().trim().to_string();
    (clip.claim, clip.kit) = (text("claim"), text("kit"));
    (clip.brief.audience, clip.brief.place) = (text("audience"), text("place"));
    clip.brief.seconds = args["seconds"].as_f64();
    if let Some(shape) = arg_opt_str(args, "shape") {
        clip.size = Size::of_shape(shape).ok_or_else(|| {
            ToolError::new(format!("`shape` must be one of {}.", shapes().join(", ")))
        })?;
    }
    if let Some(fps) = args.get("fps") {
        clip.fps = match fps.as_u64() {
            Some(30) => 30,
            Some(60) => 60,
            _ => return err("`fps` must be 30 or 60."),
        };
    }
    if let Some(colors) = own_colors::changed(&clip, &args[own_colors::FIELD])? {
        clip.extra.insert(own_colors::FIELD.into(), colors);
    }
    let mut scenes: Vec<Value> = Vec::new();
    for given in args["scenes"].as_array().into_iter().flatten() {
        let name = arg_str(given, "name")?;
        let Some(seconds) = given["seconds"].as_f64() else {
            return err(format!("Say how many `seconds` the scene `{name}` plays."));
        };
        let taken = |id: &str| scenes.iter().any(|scene| scene["id"] == id);
        let id = match arg_opt_str(given, "id") {
            Some(id) => id.to_string(),
            None => fresh_id(name, taken),
        };
        let mut scene = json!({ "id": id, "name": name, "seconds": seconds });
        for key in ["words", "picture"] {
            if let Some(text) = arg_opt_str(given, key) {
                scene[key] = json!(text);
            }
        }
        scene[crate::begins::FIELD] = given[crate::begins::FIELD].clone();
        crate::edits::known_begins(&mut scene)?;
        scenes.push(scene);
    }
    // Read as the file is, so the ids are held to the same rules.
    let mut json = json!(clip);
    json["scenes"] = json!(scenes);
    Clip::from_json(json).map_err(|e| ToolError::new(format!("The clip {e}.")))
}

/// An id made from a name, that nothing has yet.
pub(crate) fn fresh_id(name: &str, taken: impl Fn(&str) -> bool) -> String {
    let mut id = String::new();
    for c in name.to_lowercase().chars() {
        if id.len() == 40 {
            break;
        }
        if c.is_ascii_alphanumeric() {
            id.push(c);
        } else if !id.is_empty() && !id.ends_with('-') {
            id.push('-');
        }
    }
    let id = id.trim_end_matches('-');
    let id = if is_plain_id(id) && !kept_by_windows(id) { id } else { "scene" };
    let numbered = (2..).map(|n| format!("{id}-{n}"));
    std::iter::once(id.to_string())
        .chain(numbered)
        .find(|id| !taken(id))
        .expect("numbers never end")
}

/// Whether Windows allows no file of this name, whatever comes after its dot. A clip made elsewhere has to
/// open there too.
pub(crate) fn kept_by_windows(name: &str) -> bool {
    let port = name.strip_prefix("com").or_else(|| name.strip_prefix("lpt"));
    let numbered = port.is_some_and(|n| matches!(n.as_bytes(), [b'1'..=b'9']));
    numbered || ["con", "prn", "aux", "nul"].contains(&name)
}

fn outline(contents: &Contents, mut problems: Vec<String>) -> Value {
    let Contents { clip, timelines, files, threads, .. } = contents;
    problems.extend(clip.problems());
    problems.extend(script::findings(contents));
    let spans = clip.spans(clip.fps);
    let said = files.get(SCRIPT).map_or("", String::as_str);
    let scenes: Vec<Value> = clip
        .scenes
        .iter()
        .map(|scene| {
            let mut out = json!(scene);
            let source = files.get(&code_file(&scene.id));
            out["built"] = json!(source.is_some());
            if let Some(span) = spans.iter().find(|span| span.scene == scene.id) {
                out["startsAt"] = json!(span.at as f64 / 1000.0);
                out["frames"] = json!(span.frames);
            }
            if let Some(said) = narration(said, &scene.id) {
                out["narration"] = json!(said);
            }
            if let Some(source) = source {
                out["version"] = json!(version(source));
                if let Some(problem) = code::problem(&scene.id, source) {
                    problems.push(format!("Scene `{}` cannot be drawn. {problem}", scene.id));
                }
            }
            problems.extend(edits::scene_problems(contents, &scene.id, scene.seconds));
            let tracks =
                timelines.get(&scene.id).and_then(|timeline| timeline["tracks"].as_object());
            let tracks: Vec<_> = tracks.into_iter().flat_map(|tracks| tracks.keys()).collect();
            if !tracks.is_empty() {
                out["tracks"] = json!(tracks);
            }
            out
        })
        .collect();
    let beside: Vec<_> = files.keys().filter(|path| !path.starts_with("scenes/")).collect();
    let mut out = json!(clip);
    out["scenes"] = json!(scenes);
    out["seconds"] = json!(clip.millis() as f64 / 1000.0);
    out["frames"] = json!(spans.last().map_or(0, |span| span.start + span.frames));
    out["files"] = json!(beside);
    let ids: Vec<&str> = clip.scenes.iter().map(|scene| &*scene.id).collect();
    if let Some(words) = unplaced(said, &ids) {
        out["narrationWithoutScene"] = json!(words);
    }
    out["problems"] = json!(problems);
    let waiting = threads.values().filter(|thread| thread.needs_claude()).count();
    if waiting > 0 {
        out["waiting"] = json!(format!("{waiting} for you. Read them with get_feedback."));
    }
    let suggestions = suggest::outline(contents);
    if !suggestions.is_empty() {
        out["suggestions"] = json!(suggestions);
    }
    out
}

pub(crate) fn list(root: &Path) -> Value {
    let clips = find_folders(root, |path| holds_clip(root, path)).into_iter().map(|path| {
        let read = std::fs::read(root.join(&path).join(MANIFEST));
        match read.map_err(|e| format!("could not be read: {e}")).and_then(|bytes| {
            Clip::read(&bytes).map_err(|e| e.to_string())
        }) {
            Ok(clip) => json!({ "path": path, "title": clip.title, "scenes": clip.scenes.len(), "seconds": clip.millis() as f64 / 1000.0 }),
            Err(why) => json!({ "path": path, "problem":
                // What is wrong in the file says nothing to a person, and Claude reads it there.
                if why.starts_with("is not valid") { format!("Its `{MANIFEST}` is damaged.") }
                else { format!("`{MANIFEST}` {why}.") }
            }),
        }
    });
    json!({ "clips": clips.collect::<Vec<_>>() })
}

/// The clips for the page of all clips, last changed first, each with the scene that is its picture.
pub(crate) fn list_for_page(root: &Path) -> Value {
    let mut out = list(root);
    for clip in out["clips"].as_array_mut().into_iter().flatten() {
        let folder = root.join(clip["path"].as_str().unwrap_or_default());
        let scenes = std::fs::read_dir(folder.join("scenes")).into_iter().flatten().flatten();
        let files = scenes.map(|entry| entry.path()).chain([folder.join(MANIFEST)]);
        let changed = files.filter_map(|file| file.metadata().ok()?.modified().ok()).max();
        let changed = changed.and_then(|at| at.duration_since(std::time::UNIX_EPOCH).ok());
        clip["changed"] = json!(changed.map_or(0, |at| at.as_millis() as u64));
        let read = std::fs::read(folder.join(MANIFEST));
        let read = read.map_err(|e| ReadError::Broken(e.to_string()));
        let read = read.and_then(|bytes| Clip::read(&bytes));
        if let Err(why) = &read {
            clip["problem"] = json!(files::trouble(why));
        }
        let mut scenes = read.iter().flat_map(|clip| &clip.scenes).filter(|scene| !scene.hidden);
        if let Some(cover) = scenes.find(|scene| folder.join(code_file(&scene.id)).is_file()) {
            clip["cover"] = json!(cover.id);
        }
    }
    if let Some(clips) = out["clips"].as_array_mut() {
        clips.sort_by_key(|clip| std::cmp::Reverse(clip["changed"].as_u64()));
    }
    out
}

/// The folders of the clips in the project.
pub(crate) fn find_all(root: &Path) -> Vec<String> {
    find_folders(root, |path| holds_clip(root, path))
}

/// The folders in the project that are what is looked for, such as clips, skipping hidden folders, build
/// output and what is inside one that was found.
pub(crate) fn find_folders(root: &Path, wanted: impl Fn(&str) -> bool) -> Vec<String> {
    // A very large project does not hold up the answer.
    find_within(root, Duration::from_secs(5), wanted)
}

/// The same, as far as they are found in this time.
pub(crate) fn find_within(
    root: &Path,
    limit: Duration,
    wanted: impl Fn(&str) -> bool,
) -> Vec<String> {
    const SKIP: [&str; 5] = ["node_modules", "target", "vendor", "dist", "build"];
    let start = Instant::now();
    let mut out = Vec::new();
    let mut left = vec![(root.to_path_buf(), 0)];
    while let Some((folder, depth)) = left.pop() {
        if start.elapsed() > limit {
            break;
        }
        for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if !entry.file_type().is_ok_and(|t| t.is_dir())
                || name.starts_with('.')
                || SKIP.contains(&&*name)
            {
                continue;
            }
            let path = entry.path();
            match project_path(root, &path).filter(|path| wanted(path)) {
                Some(path) => out.push(path),
                None if depth < 6 => left.push((path, depth + 1)),
                None => {}
            }
        }
    }
    out.sort();
    out
}
