//! What is wrong with a clip or needs a look before it is shown, each with where it is: the `check` tool,
//! and the marks on the page.

use std::path::Path;
use std::sync::Arc;

use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use clip_model::{SCRIPT, captions_language, code_file, heading, read_captions};
use serde::Serialize;
use serde_json::{Value, json};

use crate::bind::{DIAGRAM, READERS, plain, ticked};
use crate::data::{FOLDER, all_rows, rows_of};
use crate::export::{Format, Order};
use crate::film::Shot;
use crate::framing::Framing;
use crate::live::Contents;
use crate::media::Media;
use crate::module::{MotionModule, clip_path};
use crate::numbers::{Backed, said};
use crate::rows::{self, Rows};
use crate::scene::read_picture;
use crate::sound::Sounds;
use crate::timeline::TRACKS;
use crate::tools::{blocking, path_schema};
use crate::{
    captions, code, diagram, edits, footage, legible, pace, script, sheets, sound, still, templates,
};

/// One thing that was found.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Finding {
    /// What kind of thing it is: `number`, `chart`, `rows`, `template`, `pace`, `words`,
    /// `letters`, `color`, `clock`, `still`, `slow` or `scene`.
    pub kind: &'static str,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub scene: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub element: String,
    /// When it shows, in seconds from the start of the scene, or of the clip when there is no scene.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<f64>,
    /// When it is over, for what is said in a caption.
    #[serde(skip)]
    pub until: Option<f64>,
    /// When it can first be seen, when that is later than its element.
    #[serde(skip)]
    pub begins: f64,
    /// The file in `data/` that it is about, as a scene names it.
    #[serde(skip)]
    pub rows: Option<String>,
    /// The number that no row has, as it is written, so that the person can say that it is right.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number: Option<String>,
    pub message: String,
}

/// What the check says of a clip.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Checked {
    /// What would not play or be drawn, in sentences.
    pub problems: Vec<String>,
    pub findings: Vec<Finding>,
}

pub fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec::new(
            "check",
            "Check a clip before the person sees it: numbers on a scene, in the script or in the captions that no row in `data/` has, charts and diagrams that ask for something that is not there, what a template made up and nobody has changed, a first frame with nothing on it, scenes that stand still for longer than their words take to read or that take long to draw and so to export, words that show too briefly, run off the frame or almost do, are too small or hardly stand out, colors that the kit does not have, code that goes by the clock or by chance, sounds that do not play, narration that is longer than its scene, and rows whose workbook has newer ones: ask the person before you copy those with bind_data. Run it when a clip is written, and fix or explain what it finds.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "scene": { "type": "string", "description": "Only this scene. The whole clip when missing." }
                },
                "required": ["path"]
            }),
        )
        .read_only(),
    ]
}

impl MotionModule {
    pub(crate) async fn check(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let only = arg_opt_str(args, "scene").map(String::from);
        let contents = self.contents_of(engine, &path).await?;
        if let Some(scene) = only.as_deref().filter(|scene| contents.clip.scene(scene).is_none()) {
            return crate::edits::no_scene(&contents.clip, scene);
        }
        let Some(id) = only else {
            return Ok(ToolOutput::json(json!(self.check_all(engine, &path).await?)));
        };
        let looks = self.looks(engine, &path, Some(vec![id.clone()]), None).await?;
        let (media, root) = (self.media.clone(), self.root.clone());
        let sounds = self.sounds.clone();
        let checked = blocking(move || {
            let folder = root.join(&path);
            let mut findings = all_findings(&contents, &root, &folder);
            findings.extend(looks);
            findings.retain(|finding| finding.scene == id);
            Checked { problems: of_scene(contents, &sounds, &media, &root, &folder, &id), findings }
        });
        Ok(ToolOutput::json(json!(checked.await?)))
    }

    /// What is wrong with a clip, and what needs a look.
    async fn check_all(&self, engine: &Arc<Engine>, path: &str) -> Result<Checked, ToolError> {
        let outline = self.outline(engine, path).await?;
        let looks = self.looks(engine, path, None, None).await?;
        let contents = self.contents_of(engine, path).await?;
        let (media, root) = (self.media.clone(), self.root.clone());
        let folder = root.join(path);
        blocking(move || {
            // The outline's have narration that is longer than its scene.
            let all = outline["problems"].as_array().into_iter().flatten();
            let all = all.filter_map(Value::as_str).map(String::from).collect();
            let mut findings = all_findings(&contents, &root, &folder);
            findings.extend(looks);
            let problems = with_sounds(all, sound::problems(&contents, &media, &root, &folder));
            Checked { problems, findings }
        })
        .await
    }

    /// The same for what an export shows, with its sounds when it is heard, and with what only shows once
    /// its scenes are `drawn`.
    pub(crate) async fn check_shown(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        order: &Order,
        drawn: bool,
    ) -> Result<Checked, ToolError> {
        let mut contents = self.contents_of(engine, path).await?;
        let (shown, every) = order.shown(&contents.clip);
        // The web page has its sound too.
        let heard = !order.silent && (order.format.sound() || order.format == Format::Html);
        let said =
            order.captions.and_then(|_| captions::chosen(&contents, order.language.as_deref()));
        let said = said.map(|(language, _)| language.to_string());
        let asked = |language: &str| order.language.as_deref().is_none_or(|it| it == language);
        contents.files.retain(|file, text| {
            let Some(language) = captions_language(file) else {
                return !file.starts_with("captions/");
            };
            // One that cannot be read may be why the export has other captions, or none.
            said.as_deref() == Some(language)
                || (order.captions.is_some() && asked(language) && read_captions(text).is_err())
        });
        let framing = order.framing(&contents.clip).map_err(ToolError::new)?;
        let scenes = shown.iter().map(|it| it.scene.clone()).collect();
        let looks = match drawn {
            true => self.looks(engine, path, Some(scenes), framing).await?,
            false => Vec::new(),
        };
        // These are of the clip's folder and its kit, whatever is shown.
        let mut problems = self.store.problems(path);
        let (kits, kit) = (self.kits.clone(), contents.clip.kit.clone());
        let (media, root) = (self.media.clone(), self.root.clone());
        let (folder, sounds) = (root.join(path), self.sounds.clone());
        blocking(move || {
            let heard = heard.then_some(&*sounds);
            let mut checked =
                of_shown(contents, looks, &media, (&root, &folder), &shown, every, heard);
            problems.extend(kits.for_clip(&kit).problems);
            problems.append(&mut checked.problems);
            Checked { problems, ..checked }
        })
        .await
    }

    /// The findings of an open clip, for its page. `drawn` adds those that its scenes are drawn for, which
    /// can take a while.
    pub(crate) async fn findings(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        drawn: bool,
    ) -> Result<Vec<Finding>, ToolError> {
        let contents = self.contents_of(engine, path).await?;
        let (root, folder) = (self.root.clone(), self.root.join(path));
        let mut found = blocking(move || {
            let mut found = findings(&contents, &root, &folder);
            found.extend(brief(&contents));
            found
        })
        .await?;
        if drawn {
            found.extend(self.looks(engine, path, None, None).await?);
        }
        Ok(found)
    }

    /// What only shows once scenes are drawn: these, or all that play.
    async fn looks(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        only: Option<Vec<String>>,
        framing: Option<Framing>,
    ) -> Result<Vec<Finding>, ToolError> {
        // One at a time, each for the clip as it is by then, so changes in a row do not pile up.
        let turn = self.films.looking.clone().lock_owned().await;
        let shot = self.shot(engine, path).await?;
        let (films, renderer) = (self.films.clone(), self.renderer.clone());
        blocking(move || {
            // Kept until the drawing is done, also when nobody waits for the answer any more.
            let _turn = turn;
            looks(&shot, only.as_deref(), &renderer, (&films.words, &films.watched), framing)
        })
        .await
    }

    pub(crate) async fn contents_of(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<Contents, ToolError> {
        let live = self.open(engine, path).await?;
        Ok(self.store.contents(live.doc())?)
    }
}

fn looks(
    shot: &Shot,
    only: Option<&[String]>,
    renderer: &canvas_motion::Renderer,
    (known, watched): (&legible::Known, &still::Known),
    framing: Option<Framing>,
) -> Vec<Finding> {
    let mut out = Vec::new();
    let wanted = |scene: &&clip_model::Scene| match only {
        Some(ids) => ids.contains(&scene.id),
        None => !scene.hidden,
    };
    let scenes: Vec<_> = shot.contents.clip.scenes.iter().filter(wanted).collect();
    // A few at a time: each starts a process, and has all of its frames in it.
    let alone = canvas_motion::Renderer { workers: 1, ..renderer.clone() };
    for some in scenes.chunks(renderer.workers.max(1)) {
        let found = std::thread::scope(|scope| {
            let alone = &alone;
            let look = |scene| {
                scope.spawn(move || {
                    let words = legible::words(shot, scene, renderer, known, framing);
                    (words, still::findings(shot, scene, alone, (known, watched)))
                })
            };
            let looks: Vec<_> = some.iter().map(|scene| look(*scene)).collect();
            looks.into_iter().map(|look| look.join().unwrap_or_default()).collect::<Vec<_>>()
        });
        for (scene, (words, still)) in some.iter().zip(found) {
            let letters = legible::letters(shot, scene);
            // The drawing says it of the first letter only.
            let told =
                |found: &Finding| !letters.is_empty() && found.message.contains(legible::NO_FONT);
            out.extend(words.into_iter().filter(|found| !told(found)));
            out.extend(letters);
            out.extend(legible::off_kit(&shot.contents, scene, &shot.style));
            out.extend(legible::restless(&shot.contents, scene));
            out.extend(still);
        }
    }
    out
}

/// Problems of the clip with those of its sounds. What the mix says of a sound stands for what was said
/// of it without mixing. Of one in a scene that is left out, the mix says nothing.
fn with_sounds(mut problems: Vec<String>, sounds: Vec<String>) -> Vec<String> {
    let named = |text: &str| {
        text.strip_prefix("The sound `").and_then(|text| Some(text.split_once('`')?.0.to_string()))
    };
    let mixed: Vec<_> = sounds.iter().filter_map(|text| named(text)).collect();
    problems.retain(|text| named(text).is_none_or(|sound| !mixed.contains(&sound)));
    problems.extend(sounds);
    problems
}

/// A stretch of a scene that an export shows, in seconds.
pub(crate) struct Shown {
    pub scene: String,
    /// When it begins in the clip, which a scene that is left out of the clip does not.
    pub start: Option<f64>,
    pub from: f64,
    pub to: f64,
    /// Whether it is the whole scene.
    pub whole: bool,
}

/// What needs a look in some stretches of the clip, and what is wrong there. `every` is that they are all
/// that plays.
fn of_shown(
    mut contents: Contents,
    looks: Vec<Finding>,
    media: &Media,
    (root, folder): (&Path, &Path),
    shown: &[Shown],
    every: bool,
    heard: Option<&Sounds>,
) -> Checked {
    let of = |id: &str| shown.iter().find(|it| it.scene == id);
    let sounds = if let Some(sounds) = heard {
        // Music has no scene, and a sound of a scene that is gone is not heard anywhere.
        let gone = |id: &str| every && contents.clip.scene(id).is_none();
        sound::problems_in(sounds, &contents, media, root, folder, |scene| {
            scene.is_none_or(|id| of(id).is_some() || gone(id))
        })
    } else {
        Vec::new()
    };
    let mut problems = Vec::new();
    if every {
        let mut playing = contents.clip.clone();
        playing.scenes.retain(|scene| !scene.hidden);
        problems = playing.problems();
    }
    let every_scene: Vec<_> = contents.clip.scenes.iter().map(|scene| scene.id.clone()).collect();
    // Captions of a scene that is gone show nowhere.
    let (words, _) = captions::all(&contents);
    let mut said: Vec<String> = words.into_values().flatten().map(|it| it.scene).collect();
    said.retain(|id| of(id).is_some() || (every && contents.clip.scene(id).is_none()));
    said.sort();
    said.dedup();
    for id in &said {
        for problem in captions::problems(&contents, Some(id)) {
            // One of a file is told for each scene.
            if !problems.contains(&problem) {
                problems.push(problem);
            }
        }
    }
    // With only these scenes, rows are told at the first of them that reads them.
    contents.clip.scenes.retain(|scene| of(&scene.id).is_some());
    for scene in &mut contents.clip.scenes {
        scene.hidden = false;
    }
    // Rows are in it when one of its scenes names them, or when it is the clip and no scene does.
    let reads = |scene: &str, file: &str| {
        let source = contents.files.get(&code_file(scene));
        source.is_some_and(|source| {
            rows_of(&contents.files, source).iter().any(|(name, _)| *name == file)
        })
    };
    let in_it = |file: &str| {
        shown.iter().any(|it| reads(&it.scene, file))
            || (every && !every_scene.iter().any(|scene| reads(scene, file)))
    };
    let mut findings = all_findings(&contents, root, folder);
    findings.extend(looks);
    findings.retain(|finding| match (of(&finding.scene), finding.at) {
        // What came before a stretch still shows in it, unless it has left.
        (Some(shown), Some(_)) => {
            shown.whole || {
                let (begins, ends) = seen(&contents, finding);
                begins < shown.to && ends > shown.from
            }
        }
        (Some(_), None) => true,
        _ if !finding.scene.is_empty() => false,
        // A caption, by its time in the clip.
        (None, Some(at)) => shown.iter().any(|it| {
            let until = finding.until.unwrap_or(at).max(at + 0.001);
            it.start.is_some_and(|start| at < start + it.to && until > start + it.from)
        }),
        // Rows, and what the clip claims.
        (None, None) => finding.rows.as_deref().map_or(every, in_it),
    });
    for scene in &contents.clip.scenes {
        problems.extend(scene_problems(&contents, &scene.id));
    }
    problems.extend(script::findings(&contents));
    problems.extend(footage::problems(media, root, folder, &contents));
    Checked { problems: with_sounds(problems, sounds), findings }
}

/// What would not play in one scene, and whether its narration has room there.
fn of_scene(
    mut contents: Contents,
    sounds: &Sounds,
    media: &Media,
    root: &Path,
    folder: &Path,
    id: &str,
) -> Vec<String> {
    let sounds =
        sound::problems_in(sounds, &contents, media, root, folder, |scene| scene == Some(id));
    contents.clip.scenes.retain(|scene| scene.id == id);
    let mut out = scene_problems(&contents, id);
    out.extend(script::findings(&contents));
    out.extend(footage::problems(media, root, folder, &contents));
    out.extend(captions::problems(&contents, Some(id)));
    with_sounds(out, sounds)
}

/// From when to when what a finding is about can be seen. Its `at` is when all of it is there.
fn seen(contents: &Contents, finding: &Finding) -> (f64, f64) {
    let scene = &finding.scene;
    let source = contents.files.get(&code_file(scene));
    let elements = source.and_then(|source| code::outline(scene, source).ok()).unwrap_or_default();
    let tracks = contents.timelines.get(scene).and_then(|timeline| timeline.get(TRACKS));
    let enters = |id: &str| tracks?.get(id)?["enter"]["at"].as_f64();
    let leaves = |id: &str| {
        let exit = &tracks?.get(id)?["exit"];
        // Copies leave one after another, and how many there are is not known here. A chart that was built
        // part by part leaves at once.
        let staggers = exit["stagger"].as_f64().is_some_and(|stagger| stagger > 0.0);
        if staggers && exit["preset"] != "build" {
            return None;
        }
        Some(exit["at"].as_f64()? + exit["dur"].as_f64().unwrap_or_default())
    };
    // It shows only while everything around it does.
    let mut begins = finding.begins;
    let mut ends = finding.until.unwrap_or(f64::INFINITY);
    let mut here = elements.iter().find(|element| element.id == finding.element);
    while let Some(element) = here {
        begins = begins.max(enters(&element.id).unwrap_or(0.0));
        ends = ends.min(leaves(&element.id).unwrap_or(f64::INFINITY));
        let parent = element.parent.as_deref();
        here = parent.and_then(|parent| elements.iter().find(|element| element.id == parent));
    }
    (begins, ends)
}

/// Whether a scene can be drawn, and what is wrong with its timeline.
fn scene_problems(contents: &Contents, id: &str) -> Vec<String> {
    let seconds = contents.clip.scene(id).map_or(0.0, |scene| scene.seconds);
    let source = contents.files.get(&code_file(id));
    let broken = source.and_then(|source| code::problem(id, source));
    let broken = broken.map(|why| format!("Scene `{id}` cannot be drawn. {why}"));
    broken.into_iter().chain(edits::scene_problems(contents, id, seconds)).collect()
}

/// Diagrams whose file cannot be read, and parts to point out that the file does not have.
fn diagram_problems(contents: &Contents, root: &Path, folder: &Path, scene: &str) -> Vec<Finding> {
    let source = contents.files.get(&code_file(scene));
    let elements = source.and_then(|source| code::outline(scene, source).ok()).unwrap_or_default();
    let tracks = contents.timelines.get(scene).and_then(|timeline| timeline.get(TRACKS));
    let mut out = Vec::new();
    for element in elements.iter().filter(|element| element.name == DIAGRAM) {
        let when = arrives(contents, scene, &element.id);
        let mut add = |at: f64, begins: f64, why: String| {
            out.push(Finding {
                kind: "chart",
                scene: scene.into(),
                element: element.id.clone(),
                at: Some(at),
                message: format!("In the scene `{scene}`, the diagram `{}` {why}.", element.id),
                begins,
                ..Finding::default()
            });
        };
        let Some(file) = plain(element, "of").and_then(Value::as_str) else { continue };
        let path = format!("media/{file}");
        let read = read_picture(root, folder, &path).ok().and_then(|b| String::from_utf8(b).ok());
        let drawing = match read.map(|text| diagram::read(&text)) {
            Some(Ok(drawing)) => drawing,
            Some(Err(why)) => {
                add(when, 0.0, format!("shows `{path}`, which {why}"));
                continue;
            }
            None => {
                add(when, 0.0, format!("shows `{path}`, which is missing or cannot be read"));
                continue;
            }
        };
        let ids: Vec<_> = drawing.parts.iter().map(|part| part.id.to_string()).collect();
        let keys = tracks.and_then(|tracks| tracks.get(&element.id)?.get("--pick")?.as_array());
        let keys = keys.into_iter().flatten().enumerate().filter_map(|(n, key)| {
            let pick = key[1].as_str().filter(|pick| !pick.is_empty())?;
            let at = key[0].as_f64()?;
            // Before the first key it is as at that key.
            Some((at, if n == 0 { 0.0 } else { at }, pick.to_string()))
        });
        let own = texts(&plain(element, "pick").cloned().unwrap_or(Value::Null));
        for (at, begins, pick) in own.into_iter().map(|pick| (when, 0.0, pick)).chain(keys) {
            if !ids.contains(&pick) {
                add(
                    at,
                    begins,
                    format!("points out `{pick}`, which it does not have. It has {}", ticked(&ids)),
                );
            }
        }
    }
    out
}

/// Everything that needs a look.
fn all_findings(contents: &Contents, root: &Path, folder: &Path) -> Vec<Finding> {
    let mut found = findings(contents, root, folder);
    let made_up = templates::findings(contents).into_iter();
    found.extend(made_up.map(|(scene, file, message)| {
        let rows = file.and_then(|file| Some(file.strip_prefix(FOLDER)?.to_string()));
        Finding { scene, rows, ..about("template", message) }
    }));
    found.extend(brief(contents));
    found
}

/// Words that show too briefly.
fn brief(contents: &Contents) -> impl Iterator<Item = Finding> {
    pace::brief(contents).into_iter().map(|brief| Finding {
        scene: brief.scene,
        element: brief.element,
        at: Some(brief.at),
        ..about("pace", brief.message)
    })
}

/// Everything there is to say about the clip's rows, numbers and diagrams.
pub fn findings(contents: &Contents, root: &Path, folder: &Path) -> Vec<Finding> {
    let mut out = Vec::new();
    // The rows that can be read, each with its file, and whether they are made up.
    let mut good: Vec<(&str, Rows, bool)> = Vec::new();
    for (file, read) in all_rows(contents) {
        let message = match read {
            Ok(rows) => {
                let changed = sheets::told(root, file, &rows);
                good.push((file, rows, templates::made_up_rows(contents, file)));
                changed
            }
            Err(why) => Some(format!("`{FOLDER}{file}` {why}.")),
        };
        let Some(message) = message else { continue };
        // The first chart that reads them, where the person can update them.
        let (scene, element) = reader(contents, file).unwrap_or_default();
        out.push(Finding { scene, element, rows: Some(file.into()), ..about("rows", message) });
    }
    // Rows that are made up prove nothing, but for the scene that draws them. With no others, there is
    // nothing to hold a number to.
    let own = good.iter().any(|(_, _, made_up)| !made_up);
    let backed_in = |code: &str| {
        let counts = good.iter().filter(|(file, _, made_up)| !made_up || code.contains(file));
        let mut backed = Backed::of(counts.map(|(_, rows, _)| rows));
        let known = contents.clip.extra.get(KNOWN).and_then(Value::as_array);
        known.into_iter().flatten().filter_map(Value::as_str).for_each(|n| backed.stands(n));
        backed
    };
    for scene in &contents.clip.scenes {
        out.extend(chart_problems(contents, &scene.id));
        out.extend(diagram_problems(contents, root, folder, &scene.id));
        if own {
            let code = contents.files.get(&code_file(&scene.id)).map_or("", |code| &**code);
            out.extend(scene_numbers(contents, &scene.id, &backed_in(code)));
        }
    }
    if own {
        out.extend(told_numbers(contents, &backed_in("")));
    }
    out
}

/// The first chart that reads a file, as its scene and its id.
fn reader(contents: &Contents, file: &str) -> Option<(String, String)> {
    contents.clip.scenes.iter().find_map(|scene| {
        let source = contents.files.get(&code_file(&scene.id))?;
        let elements = code::outline(&scene.id, source).ok()?;
        let reads = |element: &canvas_tsx::Element| {
            let own = plain(element, "rows").into_iter();
            let states = plain(element, "states").and_then(Value::as_array).into_iter().flatten();
            own.chain(states.map(|state| &state["rows"])).any(|rows| rows == file)
        };
        let found = elements.into_iter().find(|e| READERS.contains(&&*e.name) && reads(e))?;
        Some((scene.id.clone(), found.id))
    })
}

fn about(kind: &'static str, message: String) -> Finding {
    Finding { kind, message, ..Finding::default() }
}

/// When an element of a scene is there, as far as its track says.
pub(crate) fn arrives(contents: &Contents, scene: &str, element: &str) -> f64 {
    let track =
        contents.timelines.get(scene).and_then(|timeline| timeline.get(TRACKS)?.get(element));
    let enter = track.map(|track| &track["enter"]);
    let end = enter.and_then(|enter| Some(enter["at"].as_f64()? + enter["dur"].as_f64()?));
    end.unwrap_or(0.0)
}

/// Charts of a scene whose rows or columns are not there.
pub fn chart_problems(contents: &Contents, scene: &str) -> Vec<Finding> {
    let source = contents.files.get(&code_file(scene));
    let elements = source.and_then(|source| code::outline(scene, source).ok()).unwrap_or_default();
    let mut out = Vec::new();
    for element in elements.iter().filter(|element| READERS.contains(&&*element.name)) {
        // Every state reads what it does not say itself from the chart.
        let own = |name: &str| plain(element, name).cloned().unwrap_or(Value::Null);
        let states = own("states").as_array().filter(|s| !s.is_empty()).cloned();
        let states = states.unwrap_or_else(|| vec![json!({})]);
        let mut wrong: Vec<String> = Vec::new();
        let mut names: Vec<String> = Vec::new();
        for state in &states {
            let of =
                |name: &str| if state[name].is_null() { own(name) } else { state[name].clone() };
            let Value::String(file) = of("rows") else {
                // Rows that the code works out itself.
                if !element.props.contains_key("rows") && !element.spread {
                    wrong.push("has no `rows`, the name of a file in the clip's `data/`".into());
                }
                names.clear();
                break;
            };
            let Some(text) = contents.files.get(&format!("{FOLDER}{file}")) else {
                wrong.push(format!("reads `{FOLDER}{file}`, which is not in the clip's folder"));
                names.clear();
                break;
            };
            let Ok(rows) = rows::read(&file, text) else { continue };
            let columns: Vec<_> = rows.columns.iter().map(|column| column.name.clone()).collect();
            for column in [of("label"), of("value"), own("columns")].iter().flat_map(texts) {
                if !columns.contains(&column) {
                    wrong.push(format!(
                        "asks for the column `{column}`, and `{FOLDER}{file}` has {}",
                        ticked(&columns)
                    ));
                }
            }
            // What a `pick` can name: a row by any of its texts, or a series.
            names.extend(columns);
            let words = rows.cells.iter().flatten().filter(|cell| !cell.is_null());
            names.extend(words.map(|cell| cell.as_str().map_or(cell.to_string(), String::from)));
        }
        if !names.is_empty() {
            for pick in texts(&own("pick")).iter().filter(|pick| !names.contains(pick)) {
                wrong.push(format!("picks `{pick}`, which is not in its rows"));
            }
        }
        // A number is one line of text, and has no box to fit in.
        if element.name == "CountUp" {
            let given = |name: &&str| element.props.contains_key(*name);
            let sides: Vec<_> = ["width", "height"].iter().filter(|name| given(name)).collect();
            if !sides.is_empty() {
                wrong.push(format!(
                    "does not use {}. `x` is its middle unless `anchor` is `start` or `end`, `y` is the line that it stands on, and `size` is the size of its letters",
                    sides.iter().map(|name| format!("`{name}`")).collect::<Vec<_>>().join(" or ")
                ));
            }
            if given(&"color") {
                wrong.push("does not use `color`. Give its color as `fill`".into());
            }
        }
        wrong.dedup();
        out.extend(wrong.into_iter().map(|why| Finding {
            kind: "chart",
            scene: scene.into(),
            element: element.id.clone(),
            at: Some(arrives(contents, scene, &element.id)),
            message: format!("In the scene `{scene}`, the chart `{}` {why}.", element.id),
            ..Finding::default()
        }));
    }
    out
}

/// A text, or the texts of a list.
fn texts(value: &Value) -> Vec<String> {
    match value {
        Value::String(text) => vec![text.clone()],
        Value::Array(all) => all.iter().filter_map(|v| v.as_str().map(String::from)).collect(),
        _ => Vec::new(),
    }
}

/// The field of `clip.json` with the numbers that the person says are right without a row.
const KNOWN: &str = "knownNumbers";

/// Numbers that are typed on a scene or counted to by its timeline, and are in no row.
fn scene_numbers(contents: &Contents, scene: &str, backed: &Backed) -> Vec<Finding> {
    let source = contents.files.get(&code_file(scene));
    let elements = source.and_then(|source| code::outline(scene, source).ok()).unwrap_or_default();
    let name = contents.clip.scene(scene).map_or(scene, |scene| &*scene.name);
    let mut out = Vec::new();
    let mut add = |element: &str, at: f64, begins: f64, number: String, message: String| {
        out.push(Finding {
            kind: "number",
            scene: scene.into(),
            element: element.into(),
            at: Some(at),
            begins,
            number: Some(number),
            message,
            ..Finding::default()
        });
    };
    for element in &elements {
        let near = element.parent.as_deref().unwrap_or_default();
        let when = arrives(contents, scene, &element.id).max(arrives(contents, scene, near));
        let words = element.texts.join(" ");
        for number in said(&words).iter().filter(|number| !backed.has(number)) {
            add(
                &element.id,
                when,
                0.0,
                number.text.clone(),
                format!(
                    "In “{name}”, “{}” says {}, which is in no row of the clip's data.",
                    short(&words),
                    number.text
                ),
            );
        }
    }
    let tracks =
        contents.timelines.get(scene).and_then(|timeline| timeline.get(TRACKS)?.as_object());
    for (id, track) in tracks.into_iter().flatten() {
        let shows = elements.iter().any(|e| e.id == *id && matches!(&*e.name, "text" | "tspan"));
        let own =
            track.as_object().into_iter().flatten().filter(|(name, _)| name.starts_with("--"));
        for (_, keys) in own.filter(|_| shows) {
            let keys = keys.as_array().into_iter().flatten();
            let keys =
                keys.filter_map(|key| Some((key[0].as_f64()?, key[1].as_f64()?, key[2] == "hold")));
            let keys: Vec<_> = keys.collect();
            let Some(&(at, to, _)) = keys.last() else { continue };
            // On its way to the number, it can be rounded to it early. One that is held jumps there.
            let first = keys.iter().position(|(_, value, _)| *value == to).unwrap_or(0);
            let begins = match first.checked_sub(1) {
                None => 0.0,
                Some(_) if keys[first].2 => keys[first].0,
                Some(before) => keys[before].0,
            };
            let number = said(&format!("{}", to.abs()));
            // From 0 to 1 is how far something has come.
            if to.abs() > 1.0 && number.iter().any(|number| !backed.has(number)) {
                add(
                    id,
                    at,
                    begins,
                    to.abs().to_string(),
                    format!(
                        "In “{name}”, `{id}` counts to {to}, which is in no row of the clip's data."
                    ),
                );
            }
        }
    }
    out
}

/// The same for the script and the captions, which belong to the whole clip.
fn told_numbers(contents: &Contents, backed: &Backed) -> Vec<Finding> {
    let mut out = Vec::new();
    let told =
        contents.files.iter().filter(|(path, _)| *path == SCRIPT || path.starts_with("captions/"));
    for (path, text) in told {
        if captions_language(path).is_some() {
            for caption in read_captions(text).unwrap_or_default() {
                for number in said(&caption.text).iter().filter(|number| !backed.has(number)) {
                    let message = format!(
                        "The caption “{}” in `{path}` says {}, which is in no row of the clip's data.",
                        short(&caption.text),
                        number.text
                    );
                    out.push(Finding {
                        scene: caption.scene.clone(),
                        at: Some(caption.at),
                        begins: caption.at,
                        until: Some(caption.until),
                        number: Some(number.text.clone()),
                        ..about("number", message)
                    });
                }
            }
            continue;
        }
        let captions = path != SCRIPT;
        let mut time = None;
        let mut end = None;
        let mut scene = "";
        for (n, line) in text.lines().enumerate() {
            if captions && line.contains("-->") {
                time = line.split("-->").next().map(str::trim);
                let after = line.split("-->").nth(1).and_then(|to| to.split_whitespace().next());
                end = after.and_then(seconds);
                continue;
            }
            // The number of a caption in an SRT file.
            if captions && line.trim().bytes().all(|b| b.is_ascii_digit()) {
                continue;
            }
            if !captions && let Some(id) = heading(line) {
                scene = id;
            }
            // The headings of the script are not said.
            if !captions && (line.starts_with("# ") || heading(line).is_some()) {
                continue;
            }
            let line = line.trim_start_matches(['#', '-', '*', ' ']);
            for number in said(line).iter().filter(|number| !backed.has(number)) {
                let place = match &time {
                    Some(time) => format!("At {time} in `{path}`"),
                    // The page and Claude name the scene themselves.
                    None if !scene.is_empty() => "What is said here".into(),
                    None => format!("On line {} of `{path}`", n + 1),
                };
                let message = format!(
                    "{place}, “{}” says {}, which is in no row of the clip's data.",
                    short(line),
                    number.text
                );
                out.push(Finding {
                    scene: scene.into(),
                    at: time.and_then(seconds),
                    until: end,
                    number: Some(number.text.clone()),
                    ..about("number", message)
                });
            }
        }
    }
    out
}

/// The time of a caption, such as 00:01:02.500 or, in an SRT file, 00:01:02,500.
fn seconds(time: &str) -> Option<f64> {
    let time = time.replace(',', ".");
    time.split(':').try_fold(0.0, |all, part| Some(all * 60.0 + part.parse::<f64>().ok()?))
}

fn short(words: &str) -> String {
    let words = words.split_whitespace().collect::<Vec<_>>().join(" ");
    match words.chars().count() {
        0..=60 => words,
        _ => format!("{}…", words.chars().take(58).collect::<String>().trim_end()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_of_a_sound_once_what_is_wrong() {
        let all = |texts: &[&str]| texts.iter().map(|text| text.to_string()).collect::<Vec<_>>();
        let said = all(&["The sound `a` does not play: x.", "The sound `b` does not play: y."]);
        let mixed = all(&["The sound `a`: x", "The clip is too long."]);
        let both = ["The sound `b` does not play: y.", "The sound `a`: x", "The clip is too long."];
        assert_eq!(with_sounds(said, mixed), both);
    }
}
