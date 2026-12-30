//! Claude's tools that change a clip. Each call is one step on the undo stack, and is refused whole
//! when a part of it cannot be done.

use std::collections::BTreeSet;
use std::sync::Arc;

use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::yrs::Transact;
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use canvas_tsx::{Edit, EditError};
use clip_model::{Clip, Size, Theme, code_file};
use serde_json::{Map, Value, json};

use crate::begins::{self, Begins};
use crate::captions;
use crate::code;
use crate::history::CLAUDE;
use crate::live::{self, Contents};
use crate::merge;
use crate::module::{MotionModule, clip_path};
use crate::own_colors;
use crate::parts;
use crate::presence::Work;
use crate::script::say;
use crate::sound;
use crate::suggest::Landing;
use crate::text::version;
use crate::timeline::{self, TRACKS, Timeline};
use crate::tools::{blocking, err, fresh_id, path_schema, scene_schema, shapes};

/// The fields of a timeline and of a track in a call, which say what changes and leave the rest.
const PATCH: &str = "Give only what changes; null takes a field away.";

pub fn specs() -> Vec<ToolSpec> {
    let scene_id = json!({ "type": "string", "description": "The scene's id." });
    let track = json!({
        "type": ["object", "null"],
        "description": "How one element moves. `enter` and `exit`: { at, dur, preset, ease, stagger }, with preset cut, fade, rise, drop, slide-left, slide-right, scale, grow-up, grow-right or draw. Any property (x, y, scale, scaleX, scaleY, rotate, opacity, draw, blur, fill, stroke, or the scene's own `--name`): a list of [at, value] or [at, value, ease] in time order. Eases: linear, in, out, in-out, back, hold, or four numbers. `origin`: [0.5, 0.5] is the centre. `film`, for a `Film`: the pieces of video that play, as a list of { src, at, in, out, gain, muted } in time order, where `at` is when the piece starts in the scene, and `in` and `out` are the part of the file. To trim or split, change only these."
    });
    let card = |extra: Value| {
        let mut card = scene_schema();
        for (name, schema) in extra.as_object().into_iter().flatten() {
            card["properties"][name] = schema.clone();
        }
        card
    };
    let mut change = card(json!({
        "hidden": { "type": "boolean", "description": "Left out when the clip plays and in exports." }
    }));
    change["required"] = json!(["id"]);
    vec![
        ToolSpec::new(
            "edit_clip",
            "Change the clip itself or its storyboard: its title, claim, look and shape, and add, change, merge, remove or reorder scenes. Give only what changes.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "title": { "type": "string" },
                    "claim": { "type": "string", "description": "The one thing the clip says, in a sentence." },
                    "audience": { "type": "string" },
                    "place": { "type": "string" },
                    "seconds": { "type": "number", "exclusiveMinimum": 0, "description": "How long the person wants it to be. The scenes keep their lengths." },
                    "shape": { "enum": shapes() },
                    "fps": { "enum": [30, 60] },
                    "kit": { "type": "string", "description": "The id of the kit it takes its look from." },
                    "colors": own_colors::schema(),
                    "theme": { "enum": ["light", "dark"] },
                    "add": {
                        "type": "array",
                        "items": card(json!({ "after": { "type": "string", "description": "The id of the scene it follows. At the end when missing, and `start` puts it first." } }))
                    },
                    "merge": { "type": "array", "items": { "type": "string" }, "description": "Ids of scenes to make one with the scene after each. The words, narration, sounds and lengths of both are kept, and `change` can then reword it. Two scenes that are both drawn cannot be merged." },
                    "change": { "type": "array", "items": change },
                    "remove": { "type": "array", "items": { "type": "string" }, "description": "Ids of scenes. Their code, timing, narration and sounds go too." },
                    "order": { "type": "array", "items": { "type": "string" }, "description": "The ids of all scenes, in the order they play." }
                },
                "required": ["path"]
            }),
        ),
        ToolSpec::new(
            "write_scene",
            "Write what is on a scene, and when it moves. Give `source`, the whole TSX file, or `edits` to a file that is there. The default export draws SVG in the pixels of the frame, with colours and fonts from `@kit`. Give every element that moves a `data-dc-id`, and put its timing in `timeline`, never in the code.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "scene": scene_id,
                    "source": { "type": "string" },
                    "edits": {
                        "type": "array",
                        "description": "Pieces of the code to replace. `old` has to be there exactly once.",
                        "items": {
                            "type": "object",
                            "properties": { "old": { "type": "string" }, "new": { "type": "string" } },
                            "required": ["old", "new"]
                        }
                    },
                    "version": { "type": "string", "description": "The version you read, from read_scene. With it, nothing is written when the code has changed since." },
                    "timeline": {
                        "type": "object",
                        "description": "The scene's whole timeline: `tracks` by element id, and `camera` with keyframes of x, y, zoom and rotate.",
                        "properties": { "tracks": { "type": "object", "additionalProperties": track }, "camera": { "type": "object" } },
                        "additionalProperties": true
                    }
                },
                "required": ["path", "scene"]
            }),
        ),
        ToolSpec::new(
            "set_text",
            "Change the words of one element of a scene, and nothing else.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "scene": scene_id,
                    "element": { "type": "string", "description": "The element's id." },
                    "text": { "type": "string" },
                    "run": { "type": "integer", "minimum": 0, "description": "Which of the element's `runs`, from 0, when it has more than one." }
                },
                "required": ["path", "scene", "element", "text"]
            }),
        ),
        ToolSpec::new(
            "set_timing",
            &format!(
                "Change when things happen: how long a scene lasts, how its elements arrive, move and leave, and the camera. {PATCH} Times are seconds from the start of the scene."
            ),
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "scene": scene_id,
                    "seconds": { "type": "number", "exclusiveMinimum": 0, "description": "How long the scene lasts." },
                    "tracks": { "type": "object", "additionalProperties": track, "description": format!("By element id. {PATCH}") },
                    "camera": { "type": "object", "description": format!("Keyframes of x and y (the point in the middle of the frame), zoom and rotate. {PATCH}") }
                },
                "required": ["path", "scene"]
            }),
        ),
    ]
}

/// What a change of a clip did.
struct Changed {
    out: Value,
    /// The elements that moved or look different, when it was about one scene.
    elements: Vec<String>,
    /// Whether it is a suggestion now, so nothing on the canvas changed yet.
    suggested: bool,
}

impl MotionModule {
    /// Change a clip as Claude, in one step, while its pages show what for. The change becomes a
    /// suggestion when the call or the clip asks for that ([`crate::suggest`]).
    pub(crate) async fn edit(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        work: impl FnOnce(&Clip) -> Work,
        make: impl FnOnce(&mut Contents) -> Result<Value, ToolError> + Send + 'static,
    ) -> Result<Value, ToolError> {
        let live = self.open(engine, path).await?;
        let work = work(&self.store.contents(live.doc())?.clip);
        self.presence.show(&live, &work);
        let (doc, scene) = (live.doc().clone(), work.scene.clone());
        let (landing, store) = (Landing::current(), self.store.clone());
        let changed = blocking(move || {
            // Read and written in one transaction, so nothing that a person does meanwhile is lost.
            let mut txn = doc.transact_mut_with(CLAUDE);
            let from = live::read(&txn, None)?;
            let touched = store.touched(&doc, &from.clip);
            let mut to = landing.start(&from)?;
            let out = make(&mut to)?;
            for timeline in to.timelines.values_mut() {
                *timeline = timeline::as_written(std::mem::take(timeline));
            }
            if let Some(problem) = new_problem(&from.clip, &to.clip) {
                return err(problem);
            }
            let elements = scene.map(|scene| moved(&from, &to, &scene)).unwrap_or_default();
            let suggested = landing.land(&from, &mut to, touched)?;
            live::change(&mut txn, &from, &to);
            Ok(Changed { out, elements, suggested })
        })
        .await?;
        let Changed { out, elements, suggested } = changed.inspect_err(|_| {
            // Nothing changed, so there is nothing to mark.
            self.presence.show(&live, &Work { changed: false, ..work.clone() });
        })?;
        let work = if suggested { work } else { work.done(elements) };
        self.presence.show(&live, &work);
        Ok(out)
    }

    pub(crate) async fn edit_clip(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        if let Some(kit) = arg_opt_str(args, "kit") {
            let (kits, kit) = (self.kits.clone(), kit.to_string());
            let known = blocking(move || {
                let ids: Vec<String> = kits.all().kits.into_iter().map(|kit| kit.id).collect();
                (ids.contains(&kit), kit, ids)
            });
            if let (false, kit, ids) = known.await? {
                return err(format!(
                    "The kit `{kit}` is not installed. There is {}.",
                    ids.iter().map(|id| format!("`{id}`")).collect::<Vec<_>>().join(", ")
                ));
            }
        }
        if !args[own_colors::FIELD].is_null() {
            let kit = match arg_opt_str(args, "kit") {
                Some(kit) => kit.to_string(),
                None => self.contents_of(engine, &path).await?.clip.kit,
            };
            self.colors_fit(args, &kit).await?;
        }
        let args = args.clone();
        let work = |_: &Clip| Work::on_clip("Changing the storyboard");
        self.edit(engine, &path, work, move |to| edit_clip(to, &args)).await?;
        Ok(ToolOutput::json(self.outline(engine, &path).await?))
    }

    pub(crate) async fn write_scene(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let (path, scene) = self.scene_named(args)?;
        let (id, args) = (scene.clone(), args.clone());
        let work = move |clip: &Clip| on_scene(clip, &id);
        let out = self.edit(engine, &path, work, move |to| write_scene(to, &scene, &args)).await?;
        Ok(ToolOutput::json(out))
    }

    pub(crate) async fn set_text(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let (path, scene) = self.scene_named(args)?;
        let edit = Edit::SetText {
            id: arg_str(args, "element")?.into(),
            text: arg_str(args, "text")?.into(),
            run: args["run"].as_u64().map(|run| run as usize),
        };
        let id = scene.clone();
        let work = move |clip: &Clip| on_scene(clip, &id);
        let make = move |to: &mut Contents| {
            let source = source_of(to, &scene)?;
            let edited = code::edit(&scene, source, &[edit]).map_err(refused)?;
            let out = json!({ "scene": scene, "version": version(&edited.source) });
            to.files.insert(code_file(&scene), edited.source);
            Ok(out)
        };
        Ok(ToolOutput::json(self.edit(engine, &path, work, make).await?))
    }

    pub(crate) async fn set_timing(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let (path, scene) = self.scene_named(args)?;
        let (id, args) = (scene.clone(), args.clone());
        let work = move |clip: &Clip| on_scene(clip, &id);
        let out = self.edit(engine, &path, work, move |to| set_timing(to, &scene, &args)).await?;
        Ok(ToolOutput::json(out))
    }

    fn scene_named(&self, args: &Value) -> Result<(String, String), ToolError> {
        Ok((clip_path(arg_str(args, "path")?)?, arg_str(args, "scene")?.to_string()))
    }
}

pub(crate) fn on_scene(clip: &Clip, id: &str) -> Work {
    let name = clip.scene(id).map_or(id, |scene| &scene.name);
    Work::on_scene("Editing", id, name)
}

/// What is wrong with the clip now and was not before, so that an old mistake does not stop every edit.
fn new_problem(from: &Clip, to: &Clip) -> Option<String> {
    let before = from.problems();
    to.problems().into_iter().find(|problem| !before.contains(problem))
}

/// The elements of a scene that look different or move otherwise.
fn moved(from: &Contents, to: &Contents, scene: &str) -> Vec<String> {
    let mut out: BTreeSet<String> = BTreeSet::new();
    let file = code_file(scene);
    if let (Some(from), Some(to)) = (from.files.get(&file), to.files.get(&file))
        && from != to
    {
        out.extend(code::touched(scene, from, to));
    }
    let tracks = |contents: &Contents| -> Map<String, Value> {
        let timeline = contents.timelines.get(scene);
        timeline.and_then(|t| t.get(TRACKS)?.as_object().cloned()).unwrap_or_default()
    };
    let (from, to) = (tracks(from), tracks(to));
    out.extend(
        to.iter().filter(|(id, track)| from.get(*id) != Some(*track)).map(|(id, _)| id.clone()),
    );
    out.into_iter().collect()
}

pub(crate) fn no_scene<T>(clip: &Clip, id: &str) -> Result<T, ToolError> {
    let ids: Vec<_> = clip.scenes.iter().map(|s| format!("`{}`", s.id)).collect();
    err(match ids.is_empty() {
        true => format!("There is no scene `{id}`. The clip has no scenes yet."),
        false => format!("There is no scene `{id}`. The clip has {}.", ids.join(", ")),
    })
}

pub(crate) fn source_of<'a>(contents: &'a Contents, scene: &str) -> Result<&'a String, ToolError> {
    if contents.clip.scene(scene).is_none() {
        return no_scene(&contents.clip, scene);
    }
    contents.files.get(&code_file(scene)).ok_or_else(|| {
        ToolError::new(format!("The scene `{scene}` has no code yet. Write it with write_scene."))
    })
}

pub(crate) fn refused(why: EditError) -> ToolError {
    ToolError::new(match why {
        EditError::Broken(why) => {
            format!("The scene does not compile, so it cannot be edited. {why}")
        }
        EditError::Refused(why) if why.suggest => {
            format!("{} Change the code with write_scene instead.", why.message)
        }
        EditError::Refused(why) => why.message,
    })
}

fn edit_clip(to: &mut Contents, args: &Value) -> Result<Value, ToolError> {
    let given = args.as_object().into_iter().flatten();
    if given
        .filter(|(key, value)| *key != "path" && (*key == own_colors::FIELD || !value.is_null()))
        .count()
        == 0
    {
        return err(
            "Say what to change: the title, the look, or the scenes with `add`, `change`, `merge`, `remove` or `order`.",
        );
    }
    let clip = &mut to.clip;
    let text = |key: &str| arg_opt_str(args, key).map(|text| text.trim().to_string());
    if let Some(title) = text("title") {
        if title.is_empty() {
            return err("Give the clip a title.");
        }
        clip.title = title;
    }
    for (field, given) in [
        (&mut clip.claim, "claim"),
        (&mut clip.kit, "kit"),
        (&mut clip.brief.audience, "audience"),
        (&mut clip.brief.place, "place"),
    ] {
        if let Some(text) = text(given) {
            *field = text;
        }
    }
    if let Some(given) = args.get(own_colors::FIELD) {
        match own_colors::changed(clip, given)? {
            Some(colors) => clip.extra.insert(own_colors::FIELD.into(), colors),
            None => clip.extra.shift_remove(own_colors::FIELD),
        };
    }
    if let Some(seconds) = args["seconds"].as_f64() {
        clip.brief.seconds = Some(seconds);
    }
    if let Some(shape) = arg_opt_str(args, "shape") {
        clip.size = Size::of_shape(shape).ok_or_else(|| {
            ToolError::new(format!("`shape` must be one of {}.", shapes().join(", ")))
        })?;
    }
    match args["fps"].as_u64() {
        None => {}
        Some(fps @ (30 | 60)) => clip.fps = fps as u32,
        Some(_) => return err("`fps` must be 30 or 60."),
    }
    match arg_opt_str(args, "theme") {
        None => {}
        Some("light") => clip.theme = Theme::Light,
        Some("dark") => clip.theme = Theme::Dark,
        Some(_) => return err("`theme` must be light or dark."),
    }
    let list = |key: &str| args[key].as_array().into_iter().flatten();
    for id in list("remove").filter_map(Value::as_str) {
        if to.clip.scene(id).is_none() {
            return no_scene(&to.clip, id);
        }
        say(to, id, "");
        to.clip.scenes.retain(|scene| scene.id != id);
        to.timelines.remove(id);
        to.files.remove(&code_file(id));
        captions::drop_scene(to, id);
        // Its sounds have nothing left to count their time from.
        to.clip.audio.retain(|cue| cue.extra.get("scene").and_then(Value::as_str) != Some(id));
    }
    for id in list("merge").filter_map(Value::as_str) {
        merge::with_next(to, id)?;
    }
    let clip = &mut to.clip;
    for card in list("change") {
        let id = arg_str(card, "id")?;
        let Some(scene) = clip.scenes.iter_mut().find(|scene| scene.id == id) else {
            return no_scene(clip, id);
        };
        let mut json = json!(scene);
        let begins = card.get(begins::FIELD).is_some();
        for (key, value) in card.as_object().into_iter().flatten() {
            json[key] = value.clone();
        }
        // One that a newer version wrote stays as it is.
        if begins {
            known_begins(&mut json)?;
        }
        *scene = serde_json::from_value(json)
            .map_err(|e| ToolError::new(format!("The scene `{id}` is not right: {e}.")))?;
    }
    for card in list("add") {
        let name = arg_str(card, "name")?;
        if card["seconds"].as_f64().is_none() {
            return err(format!("Say how many `seconds` the scene `{name}` plays."));
        }
        // Nor that of a scene that was merged, or its comments would go to this one.
        let taken = |id: &str| merge::place(clip, id).is_some();
        let id = match arg_opt_str(card, "id") {
            Some(id) => id.to_string(),
            None => fresh_id(name, taken),
        };
        let at = match arg_opt_str(card, "after") {
            None => clip.scenes.len(),
            Some("start") => 0,
            Some(after) => match clip.scenes.iter().position(|scene| scene.id == after) {
                Some(at) => at + 1,
                None => return no_scene(clip, after),
            },
        };
        let mut json = card.clone();
        json["id"] = json!(id);
        json.as_object_mut().map(|json| json.shift_remove("after"));
        known_begins(&mut json)?;
        let scene = serde_json::from_value(json)
            .map_err(|e| ToolError::new(format!("The scene `{name}` is not right: {e}.")))?;
        clip.scenes.insert(at, scene);
    }
    if args["order"].is_array() {
        let order: Vec<&str> = list("order").filter_map(Value::as_str).collect();
        let all: BTreeSet<&str> = clip.scenes.iter().map(|scene| &*scene.id).collect();
        if order.len() != all.len() || order.iter().copied().collect::<BTreeSet<_>>() != all {
            let all: Vec<_> = clip.scenes.iter().map(|s| format!("`{}`", s.id)).collect();
            return err(format!("`order` must have each scene once: {}.", all.join(", ")));
        }
        let place = |id: &str| order.iter().position(|other| *other == id);
        clip.scenes.sort_by_key(|scene| place(&scene.id));
    }
    // As the file is read, so ids and lengths are held to the same rules.
    to.clip =
        Clip::from_json(json!(to.clip)).map_err(|e| ToolError::new(format!("The clip {e}.")))?;
    Ok(Value::Null)
}

/// Hold how a scene begins to what can be drawn. Null is a cut.
pub(crate) fn known_begins(scene: &mut Value) -> Result<(), ToolError> {
    match scene.get(begins::FIELD) {
        None => return Ok(()),
        Some(Value::Null) => {}
        Some(own) => return Begins::check(own),
    }
    scene.as_object_mut().map(|scene| scene.shift_remove(begins::FIELD));
    Ok(())
}

/// The code that a call gives: whole, or as edits of the one that is there. Nothing when it gives none.
pub(crate) fn changed_source(
    args: &Value,
    name: &str,
    now: impl FnOnce() -> Result<String, ToolError>,
) -> Result<Option<String>, ToolError> {
    let edits = match (arg_opt_str(args, "source"), args["edits"].as_array()) {
        (Some(_), Some(_)) => return err("Give `source` or `edits`, not both."),
        (Some(source), None) => return Ok(Some(source.to_string())),
        (None, None) => return Ok(None),
        (None, Some(edits)) => edits,
    };
    let mut source = now()?;
    for edit in edits {
        let (old, new) = (arg_str(edit, "old")?, arg_str(edit, "new")?);
        match source.matches(old).count() {
            1 if !old.is_empty() => source = source.replacen(old, new, 1),
            0 => return err(format!("This is not in the code of `{name}`: {old}")),
            _ => {
                return err(format!(
                    "This is in the code of `{name}` more than once, so say more of it: {old}"
                ));
            }
        }
    }
    Ok(Some(source))
}

fn write_scene(to: &mut Contents, scene: &str, args: &Value) -> Result<Value, ToolError> {
    let Some(card) = to.clip.scene(scene) else { return no_scene(&to.clip, scene) };
    let seconds = card.seconds;
    let file = code_file(scene);
    if let Some(read) = arg_opt_str(args, "version") {
        let now = to.files.get(&file).map(|source| version(source));
        if now.as_deref() != Some(read) {
            return err(format!(
                "The scene `{scene}` has changed since you read it. Read it again with read_scene, and keep what the person did."
            ));
        }
    }
    let source = changed_source(args, scene, || source_of(to, scene).cloned())?;
    if source.is_none() && !args["timeline"].is_object() {
        return err("Give the scene's `source`, `edits` to it, or its `timeline`.");
    }
    if let Some(source) = source {
        if let Some(why) = code::problem(scene, &source) {
            return err(format!("Nothing was written, because the code cannot be drawn. {why}"));
        }
        to.files.insert(file.clone(), source);
    }
    if let Some(given) = args["timeline"].as_object() {
        let mut text = Timeline::new();
        text.insert("version".into(), json!(canvas_motion::VERSION));
        text.extend(given.clone());
        let read = timeline::read(json!(text).to_string().as_bytes());
        let read =
            read.map_err(|e| ToolError::new(format!("Nothing was written. The timeline {e}.")))?;
        to.timelines.insert(scene.into(), read);
    }
    Ok(report(to, scene, seconds))
}

fn set_timing(to: &mut Contents, scene: &str, args: &Value) -> Result<Value, ToolError> {
    let Some(card) = to.clip.scenes.iter_mut().find(|card| card.id == scene) else {
        return no_scene(&to.clip, scene);
    };
    if let Some(seconds) = args["seconds"].as_f64() {
        card.seconds = clip_model::millis(seconds) as f64 / 1000.0;
    }
    let seconds = card.seconds;
    let mut timeline = to.timelines.get(scene).cloned().unwrap_or_else(timeline::empty);
    let mut fixed = Map::new();
    if let Some(tracks) = args["tracks"].as_object() {
        let ids = pin(to, scene, &tracks.keys().map(String::as_str).collect::<Vec<_>>())?;
        for (id, (given, patch)) in ids.iter().zip(tracks) {
            if id != given {
                fixed.insert(given.clone(), json!(id));
            }
            merge(&mut timeline[TRACKS], id, patch);
        }
    }
    if let Some(patch) = args.get("camera") {
        let mut whole = Value::Object(timeline);
        merge(&mut whole, "camera", patch);
        let Value::Object(whole) = whole else { unreachable!("it was an object") };
        timeline = whole;
    }
    let read = timeline::read(json!(timeline).to_string().as_bytes());
    let read =
        read.map_err(|e| ToolError::new(format!("Nothing was changed. The timeline {e}.")))?;
    // Nothing is written for a scene where nothing moves and nothing ever did.
    if to.timelines.contains_key(scene) || read != timeline::empty() {
        to.timelines.insert(scene.into(), read);
    }
    let mut out = report(to, scene, seconds);
    if !fixed.is_empty() {
        out["newIds"] = json!(fixed);
    }
    Ok(out)
}

/// Set the fields that `patch` has in `of[name]`, and take away those that are null.
pub(crate) fn merge(of: &mut Value, name: &str, patch: &Value) {
    let Some(fields) = of.as_object_mut() else { return };
    let Some(patch) = patch.as_object() else {
        fields.shift_remove(name);
        return;
    };
    let track = fields.entry(name).or_insert_with(|| json!({}));
    let Some(track) = track.as_object_mut() else { return };
    for (field, value) in patch {
        let part = matches!(field.as_str(), "enter" | "exit") && value.is_object();
        match track.get_mut(field) {
            // An entrance keeps its preset when only its time changes.
            Some(Value::Object(had)) if part => {
                for (key, value) in value.as_object().into_iter().flatten() {
                    match value {
                        Value::Null => drop(had.shift_remove(key)),
                        value => drop(had.insert(key.clone(), value.clone())),
                    }
                }
            }
            _ if value.is_null() => drop(track.shift_remove(field)),
            _ => drop(track.insert(field.clone(), value.clone())),
        }
    }
    if track.is_empty() {
        fields.shift_remove(name);
    }
}

/// The ids to keep the elements' tracks under. Those that are not written in the code yet are written
/// there, since the ones that are worked out change with what is around them. All at once, because an
/// element that gets an id changes those of the elements inside it.
fn pin(to: &mut Contents, scene: &str, ids: &[&str]) -> Result<Vec<String>, ToolError> {
    let source = source_of(to, scene)?;
    let elements = code::outline(scene, source).map_err(ToolError::new)?;
    let mut edits = Vec::new();
    for id in ids {
        match elements.iter().find(|element| element.id == *id) {
            Some(element) if element.pinned => {}
            Some(_) => edits.push(Edit::Pin { id: id.to_string(), name: None }),
            // A track that was there for an element that is gone can still be changed or taken away.
            None if to.timelines.get(scene).is_some_and(|t| t[TRACKS].get(*id).is_some()) => {}
            None => {
                return err(format!(
                    "The scene `{scene}` has no element `{id}`. read_scene lists its elements."
                ));
            }
        }
    }
    if edits.is_empty() {
        return Ok(ids.iter().map(|id| id.to_string()).collect());
    }
    let edited = code::edit(scene, source, &edits).map_err(refused)?;
    to.files.insert(code_file(scene), edited.source);
    Ok(ids
        .iter()
        .map(|id| edited.ids.get(*id).cloned().unwrap_or_else(|| id.to_string()))
        .collect())
}

/// What Claude is told after it changed a scene.
fn report(to: &Contents, scene: &str, seconds: f64) -> Value {
    let mut out = json!({ "scene": scene, "seconds": seconds });
    if let Some(source) = to.files.get(&code_file(scene)) {
        out["version"] = json!(version(source));
    }
    let problems = scene_problems(to, scene, seconds);
    if !problems.is_empty() {
        out["problems"] = json!(problems);
    }
    out
}

/// What would not play as the scene's timeline has it, as sentences.
pub(crate) fn scene_problems(contents: &Contents, scene: &str, seconds: f64) -> Vec<String> {
    let mut problems = sound::lost(contents, scene);
    let source = contents.files.get(&code_file(scene));
    for part in source.map(|source| parts::parts_of(source)).unwrap_or_default() {
        if !contents.files.contains_key(&clip_model::part_file(&part)) {
            let file = clip_model::part_file(&part);
            let has = |one: &clip_model::Suggestion| one.changes.iter().any(|it| it.key == file);
            let waiting = contents.suggestions.iter().find(|(_, one)| has(one));
            let how = match waiting {
                Some((id, _)) => format!(
                    "The suggestion `{id}` has it: pass that id as `suggestion`, so that the two go together."
                ),
                None => "Make it with write_part.".into(),
            };
            problems.push(format!(
                "The scene `{scene}` shows the part `{part}`, which is not in the clip. {how}"
            ));
        }
    }
    let Some(timeline) = contents.timelines.get(scene) else { return problems };
    let moves = timeline::problems(timeline, Some(seconds)).into_iter();
    problems.extend(moves.map(|why| format!("In the timeline of `{scene}`, {why}")));
    if let Some(Ok(elements)) = source.map(|source| code::outline(scene, source)) {
        let written = |id: &str| elements.iter().any(|e| e.pinned && e.id == id);
        // A component can hand an id on, which the outline does not follow.
        let named = |id: &str| source.is_some_and(|source| source.contains(id));
        let tracks = timeline.get(TRACKS).and_then(Value::as_object);
        for id in tracks.into_iter().flat_map(Map::keys).filter(|id| !written(id) && !named(id)) {
            problems.push(format!(
                "In the timeline of `{scene}`, `{id}` has a track, and no element has that `data-dc-id`."
            ));
        }
    }
    problems
}
