//! Speech in clips: captions from what is said in recordings, and an AI voice that reads the script. The
//! models are in `clip-speech`. They are large, so one comes to this machine only after the person has
//! agreed, and the voice speaks only for a kit that turns it on.

use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use canvas_engine::kits::Kit;
use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use canvas_motion::Scene as Drawn;
use clip_model::{
    Caption, Clip, Cue, Extra, SCRIPT, Subtitle, captions_file, into_scenes, is_language, millis,
    narration, subtitles, write_captions,
};
use clip_speech::models::{self, Model, Shelf};
use clip_speech::{Ear, Failed, LANGUAGES, Said, VOICE_RATE, Voice, spoken};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::captions;
use crate::edits::no_scene;
use crate::footage;
use crate::live::Contents;
use crate::media::{Media, beside_copies};
use crate::module::{MotionModule, clip_path};
use crate::presence::Work;
use crate::sound::{self, keep_take};
use crate::tools::{blocking, err, fresh_id, path_schema};

/// The file of a kit's add-on for this canvas that says whether an AI voice may speak.
const SETTINGS: &str = "motion.json";
/// The field of a sound that an AI voice said.
pub const GENERATED: &str = "generated";
/// How often a tool that waits tells the pages that Claude is still at it.
const STILL_THERE: Duration = Duration::from_secs(10);
/// The voices of the model, by the name a kit gives, the first when it names none.
const SPEAKERS: [(&str, &str); 2] = [("heart", "af_heart.bin"), ("michael", "am_michael.bin")];

pub fn specs() -> Vec<ToolSpec> {
    let download = json!({ "type": "boolean", "description": "`true` fetches the model first. Only after the person has said yes to that download, with its size, in the chat." });
    vec![
        ToolSpec::new(
            "caption_recordings",
            "Write captions from what is said in the clip's videos and narration, with a speech model that runs on this machine. Nothing is sent anywhere. They take the place of the captions there, and are marked for the person to check: read them for wrong names and numbers. Without a model here, the answer says what to ask the person.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "scene": { "type": "string", "description": "The scene's id. The whole clip when missing." },
                    "src": { "type": "string", "description": "Only this file of the clip, such as `media/talk.mp4`." },
                    "language": { "type": "string", "description": "What is spoken, as a code such as `en`. Found out when missing." },
                    "model": { "enum": models::EARS.map(|model| model.id), "description": "The better one that is here when missing." },
                    "download": download
                },
                "required": ["path"]
            }),
        ),
        ToolSpec::new(
            "speak_script",
            "Have an AI voice read the script aloud, as the narration of the scenes. It is off unless the clip's kit turns it on, and the answer says so then. The clip shows that the voice is AI-generated.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "scenes": { "type": "array", "items": { "type": "string" }, "description": "The ids of scenes. All that have words when missing." },
                    "download": download
                },
                "required": ["path"]
            }),
        ),
    ]
}

/// What was heard in one file of a clip.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Heard {
    language: String,
    said: Vec<Said>,
}

/// Which recordings to caption.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Which {
    pub scene: Option<String>,
    pub src: Option<String>,
    /// What is spoken. Found out when missing.
    pub language: Option<String>,
    pub model: Option<String>,
}

/// What an AI voice said of a scene.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Take {
    pub scene: String,
    pub src: String,
    pub seconds: f64,
    /// Words that it may have said wrong.
    pub unsure: Vec<String>,
}

/// What a task has made.
#[derive(Clone)]
pub enum Made {
    Model(&'static str),
    Heard { path: String, which: Which, all: Arc<HashMap<String, Heard>> },
    Spoken(Vec<Take>),
}

/// Something that takes a while: a download, listening, or speaking.
pub struct Task {
    /// The part that is done, in ten-thousandths.
    done: AtomicU64,
    stop: AtomicBool,
    result: Mutex<Option<Result<Made, Failed>>>,
}

impl Task {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }

    pub fn done(&self) -> f64 {
        self.done.load(Ordering::Relaxed) as f64 / 10_000.0
    }

    pub fn result(&self) -> Option<Result<Made, Failed>> {
        self.result.lock().unwrap().clone()
    }

    /// Note how far it is. Answers whether to go on.
    fn go_on(&self, done: f64) -> bool {
        self.done.store((done.clamp(0.0, 1.0) * 10_000.0) as u64, Ordering::Relaxed);
        !self.stop.load(Ordering::Relaxed)
    }
}

/// The models on this machine, and what is being done with them, for all clips.
pub struct Speech {
    /// Nothing where the machine has no folder for them.
    shelf: Option<Shelf>,
    folder: Option<PathBuf>,
    tasks: Mutex<(u64, HashMap<u64, Arc<Task>>)>,
    /// One recording or text at a time, since each uses every processor.
    turn: Mutex<()>,
}

impl Speech {
    pub fn new(folder: Option<PathBuf>) -> Self {
        Self {
            shelf: folder.clone().map(Shelf::new),
            folder,
            tasks: Mutex::default(),
            turn: Mutex::default(),
        }
    }

    pub fn from_env() -> Self {
        Self::new(models::folder(|name| std::env::var_os(name)))
    }

    fn shelf(&self) -> Result<&Shelf, Failed> {
        let none = "this machine has no folder for models. Name one in CANVAS_MODELS";
        self.shelf.as_ref().ok_or_else(|| Failed::Because(none.into()))
    }

    fn has(&self, model: &Model) -> bool {
        self.shelf.as_ref().is_some_and(|shelf| shelf.has(model))
    }

    /// The model that listens when nobody chooses: the better one of those here.
    fn ear(&self) -> &'static Model {
        if self.has(&models::SMALL) { &models::SMALL } else { &models::BASE }
    }

    /// For a page: the models, and whether each is here.
    pub fn state(&self) -> Value {
        let all = models::ALL.map(|model| {
            let files =
                model.files.iter().map(|file| json!({ "url": file.url, "bytes": file.bytes }));
            json!({
                "files": files.collect::<Vec<_>>(),
                "id": model.id,
                "name": model.name,
                "about": model.about,
                "licence": model.licence,
                "maker": model.maker,
                "for": if model.id == models::VOICE.id { "voice" } else { "captions" },
                "bytes": model.bytes(),
                "here": self.has(model),
            })
        });
        json!({ "models": all, "chosen": self.ear().id, "folder": self.folder })
    }

    pub fn task(&self, id: u64) -> Option<Arc<Task>> {
        self.tasks.lock().unwrap().1.get(&id).cloned()
    }

    /// Stop every task, and say whether one is still at it.
    pub(crate) fn halt(&self) -> bool {
        let tasks = self.tasks.lock().unwrap();
        let going = tasks.1.values().filter(|task| task.result().is_none());
        going.map(|task| task.stop()).count() > 0
    }

    fn start(
        self: &Arc<Self>,
        work: impl FnOnce(&Speech, &Task) -> Result<Made, Failed> + Send + 'static,
    ) -> (u64, Arc<Task>) {
        let task = Arc::new(Task {
            done: AtomicU64::new(0),
            stop: AtomicBool::new(false),
            result: Mutex::new(None),
        });
        let id = {
            let mut tasks = self.tasks.lock().unwrap();
            tasks.0 += 1;
            let id = tasks.0;
            // The ones a page may still ask about are the last few.
            tasks.1.retain(|old, task| task.result().is_none() || old + 20 > id);
            tasks.1.insert(id, task.clone());
            id
        };
        let (speech, mine) = (self.clone(), task.clone());
        tokio::task::spawn_blocking(move || {
            // A panic still ends the wait.
            let made =
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(&speech, &mine)));
            let broke = || Failed::Because("it stopped unexpectedly".into());
            *mine.result.lock().unwrap() = Some(made.unwrap_or_else(|_| Err(broke())));
        });
        (id, task)
    }

    /// Bring a model here. Call this only once the person has agreed.
    pub fn fetch(self: &Arc<Self>, model: &'static Model) -> (u64, Arc<Task>) {
        self.start(move |speech, task| {
            let all = model.bytes() as f64;
            speech.shelf()?.fetch(model, &mut |bytes| task.go_on(bytes as f64 / all))?;
            Ok(Made::Model(model.id))
        })
    }

    /// Take in a file of a model that the person has.
    pub fn take(&self, file: &Path) -> Result<Value, Failed> {
        let model = self.shelf()?.take(file)?;
        Ok(json!({ "model": model.id, "here": self.has(model) }))
    }

    pub fn remove(&self, model: &Model) -> Result<(), Failed> {
        self.shelf()?.remove(model)
    }

    /// What is said in a file of a clip, from the last time when it is still the same file.
    fn known(&self, model: &Model, language: Option<&str>, at: &At, src: &str) -> Option<Heard> {
        let read = |language| -> Option<Heard> {
            serde_json::from_slice(&std::fs::read(at.kept(model, language, src)).ok()?).ok()
        };
        // It may have been found out to be the language that is asked for.
        let found = || read(None).filter(|heard| Some(&*heard.language) == language);
        read(language).or_else(found)
    }

    fn listen(
        &self,
        ears: &mut Option<Ear>,
        (model, language): (&Model, Option<&str>),
        at: &At,
        src: &str,
        go_on: &mut dyn FnMut(f64) -> bool,
    ) -> Result<Heard, Failed> {
        if let Some(known) = self.known(model, language, at, src) {
            return Ok(known);
        }
        let samples = sound::read(&at.media, &at.root, &at.folder, src);
        let why = |why: String| Failed::Because(why.trim_end_matches('.').into());
        let samples = samples.map_err(why)?;
        let ear = match ears {
            Some(ear) => ear,
            none => {
                let file = |name| self.shelf().map(|shelf| shelf.file(model, name));
                none.insert(Ear::open(&file("encoder.onnx")?, &file("decoder.onnx")?)?)
            }
        };
        let kept = at.kept(model, language, src);
        let (language, lines) = ear.hear(&samples, language, go_on)?;
        let heard = Heard { language, said: spoken(&lines) };
        // Kept, so that a trim or another scene with the same file does not listen again.
        let _ = kept.parent().map(std::fs::create_dir_all);
        let _ = std::fs::write(kept, json!(heard).to_string());
        Ok(heard)
    }
}

/// Where the files of a clip are.
#[derive(Clone)]
struct At {
    media: Arc<Media>,
    root: PathBuf,
    folder: PathBuf,
}

impl At {
    /// The file that keeps what a model heard in a recording.
    fn kept(&self, model: &Model, language: Option<&str>, src: &str) -> PathBuf {
        kept(&self.folder, model.id, language, src)
    }
}

/// The file in a clip's folder that keeps what a model heard in one of its recordings.
pub fn kept(folder: &Path, model: &str, language: Option<&str>, src: &str) -> PathBuf {
    beside_copies(folder, src, &format!("{model}_{}", language.unwrap_or("any")), "json")
}

fn text<'a>(cue: &'a Cue, field: &str) -> Option<&'a str> {
    cue.extra.get(field).and_then(Value::as_str)
}

fn number(cue: &Cue, field: &str) -> Option<f64> {
    cue.extra.get(field).and_then(Value::as_f64)
}

/// The recordings in which somebody may speak: the sound of videos, and narration. Another sound counts
/// when it is asked for by its file.
fn speaking(contents: &Contents, at: &At, which: &Which) -> Vec<Cue> {
    let films = footage::cues(contents, |src| {
        let file = footage::film_file(&at.root, &at.folder, src);
        file.and_then(|file| at.media.film(&file)).is_some_and(|film| film.sound)
    });
    let playing = |id: &str| contents.clip.scene(id).is_some_and(|scene| !scene.hidden);
    let own = contents.clip.audio.iter().filter(|cue| {
        let named = which.src.is_some() && text(cue, "src") == which.src.as_deref();
        !cue.muted && (cue.kind == "narration" || named) && text(cue, "scene").is_none_or(playing)
    });
    let mut all: Vec<Cue> = own.cloned().chain(films).collect();
    all.retain(|cue| {
        let Some(src) = text(cue, "src") else { return false };
        // What counts from the start of the clip may be heard in any scene.
        let here = match (&which.scene, text(cue, "scene")) {
            (Some(scene), Some(of)) => scene == of,
            _ => true,
        };
        here && which.src.as_ref().is_none_or(|only| only == src)
    });
    all
}

/// When a sound starts, in seconds of the clip.
fn starts(contents: &Contents, cue: &Cue) -> Option<f64> {
    let at = number(cue, "at").unwrap_or_default();
    let Some(scene) = text(cue, "scene") else { return Some(at) };
    let spans = contents.clip.spans(contents.clip.fps.max(1));
    let from = spans.iter().find(|span| span.scene == scene)?.at as f64 / 1000.0;
    let moment = match text(cue, "element") {
        None => 0.0,
        Some(element) => {
            let event = text(cue, "event").unwrap_or("landed");
            sound::moment(contents, scene, element, serde_json::from_value(json!(event)).ok()?)?
        }
    };
    Some(from + moment + at)
}

/// The captions of a clip with what was heard, for as long as it is heard, in place of those that were
/// there. They count from where the recordings are now.
struct Placed {
    language: String,
    /// Every caption in that language.
    captions: Vec<Caption>,
    /// How many of them are new.
    new: usize,
}

fn place(
    contents: &Contents,
    at: &At,
    which: &Which,
    heard: &HashMap<String, Heard>,
) -> Result<Placed, String> {
    // Captions are in one language each, so the one that is spoken longest has them.
    let mut languages: BTreeMap<&str, f64> = BTreeMap::new();
    for it in heard.values() {
        let long: f64 = it.said.iter().map(|said| said.until - said.at).sum();
        *languages.entry(&it.language).or_default() += long;
    }
    let longest = languages.into_iter().max_by(|a, b| a.1.total_cmp(&b.1));
    let (spoken, _) =
        longest.filter(|(_, long)| *long > 0.0).ok_or("Nobody was heard speaking there.")?;
    // `en` goes to captions that are there as `en-GB`.
    let there = captions::all(contents).0;
    let same = |it: &&&str| it.split('-').next() == Some(spoken);
    let asked = which.language.clone().filter(|it| it.split('-').next() == Some(spoken));
    let language = asked.unwrap_or_else(|| there.keys().find(same).unwrap_or(&spoken).to_string());

    let clip = &contents.clip;
    let mut spans: Vec<(u64, u64)> = Vec::new();
    let mut new: Vec<Subtitle> = Vec::new();
    for cue in speaking(contents, at, which) {
        let heard = text(&cue, "src").and_then(|src| heard.get(src));
        let Some(heard) = heard.filter(|heard| heard.language == spoken) else { continue };
        let Some(starts) = starts(contents, &cue) else { continue };
        let from = number(&cue, "in").unwrap_or_default();
        let last = heard.said.last().map_or(from, |said| said.until);
        let end = number(&cue, "out").unwrap_or(f64::MAX);
        let end = end.min(number(&cue, "seconds").map_or(f64::MAX, |long| from + long));
        let in_clip = |t: f64| millis((starts + t - from).max(0.0));
        spans.push((in_clip(from), in_clip(if end == f64::MAX { last } else { end })));
        for said in &heard.said {
            let (a, b) = (said.at.max(from), said.until.min(end));
            // A word that a trim cuts in two is not heard as one.
            if b - a > 0.25 || (b > a && b - a >= said.until - said.at - 0.001) {
                new.push(Subtitle { from: in_clip(a), to: in_clip(b), text: said.text.clone() });
            }
        }
    }
    new.sort_by_key(|it| it.from);
    for n in 1..new.len() {
        // Two people at once take turns in the captions.
        new[n - 1].to = new[n - 1].to.min(new[n].from);
    }
    let here = |scene: &str| which.scene.as_deref().is_none_or(|only| only == scene);
    let mut fresh = into_scenes(&new, clip);
    fresh.retain(|it| here(&it.scene));
    if fresh.is_empty() {
        return Err("Nobody was heard speaking there.".into());
    }
    fresh.iter_mut().for_each(|it| it.check = true);
    let starts: HashMap<_, _> =
        clip.spans(clip.fps.max(1)).into_iter().map(|span| (span.scene, span.at)).collect();
    let mut all = match contents.files.contains_key(&captions_file(&language)) {
        true => there.get(&*language).cloned().ok_or_else(|| {
            format!("The `{language}` captions cannot be read, so nothing was changed.")
        })?,
        false => Vec::new(),
    };
    all.retain(|it| {
        let Some(start) = starts.get(&it.scene).filter(|_| here(&it.scene)) else { return true };
        let (from, to) = (start + millis(it.at), start + millis(it.until));
        !spans.iter().any(|(a, b)| from < *b && to > *a)
    });
    let new = fresh.len();
    all.extend(fresh);
    Ok(Placed { language, captions: all, new })
}

/// What a kit says about an AI voice.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
struct Rules {
    #[serde(default)]
    ai: bool,
    speaker: Option<String>,
    speed: Option<f32>,
}

/// The voice that a kit turns on, or why there is none.
fn rules(kit: Option<&Kit>) -> Result<Rules, String> {
    let off = "The AI voice is off. Only a kit turns it on, for everyone who uses the kit, and this clip's kit does not. People can record the narration themselves.";
    let kit = kit.ok_or(off)?;
    let folder = kit.canvases.get("motion").ok_or(off)?;
    let file = kit.file(&format!("{}/{SETTINGS}", folder.trim_end_matches('/'))).ok_or(off)?;
    let wrong = |why: String| format!("The AI voice is off. The kit's `{SETTINGS}` {why}.");
    let read = std::fs::read(file).map_err(|e| wrong(format!("cannot be read: {e}")))?;
    let mut read: Value =
        serde_json::from_slice(&read).map_err(|e| wrong(format!("is not JSON: {e}")))?;
    if read["voice"].is_null() {
        return Err(off.into());
    }
    let rules: Rules = serde_json::from_value(read["voice"].take())
        .map_err(|e| wrong(format!("has a `voice` that cannot be read: {e}")))?;
    if !rules.ai {
        return Err(off.into());
    }
    let named = rules.speaker.as_deref();
    if named.is_some_and(|name| SPEAKERS.iter().all(|(known, _)| *known != name)) {
        let known = SPEAKERS.map(|(name, _)| format!("`{name}`")).join(" or ");
        return Err(wrong(format!("names a speaker that is not {known}")));
    }
    if rules.speed.is_some_and(|speed| !(0.7..=1.3).contains(&speed)) {
        return Err(wrong("has a `speed` that is not from 0.7 to 1.3".into()));
    }
    Ok(rules)
}

/// Whether a sound is one that an AI voice said.
fn generated(cue: &Cue) -> bool {
    cue.extra.get(GENERATED) == Some(&json!(true))
}

/// The scenes in which an AI voice is heard, by their ids.
pub fn voiced(contents: &Contents) -> Vec<&str> {
    let spans = contents.clip.spans(contents.clip.fps.max(1));
    let heard: Vec<(f64, f64)> = contents
        .clip
        .audio
        .iter()
        .filter(|cue| generated(cue) && !cue.muted)
        .filter_map(|cue| {
            let from = starts(contents, cue)?;
            let long = number(cue, "out").map(|out| out - number(cue, "in").unwrap_or_default());
            let long = number(cue, "seconds").into_iter().chain(long).reduce(f64::min);
            // One that does not say how long it is may go on to the end.
            Some((from, long.map_or(f64::MAX, |long| from + long)))
        })
        .collect();
    let voiced = |scene: &str| {
        let own = |cue: &Cue| generated(cue) && !cue.muted && text(cue, "scene") == Some(scene);
        // A scene that is left out can still be looked at by itself.
        let Some(span) = spans.iter().find(|span| span.scene == scene) else {
            return contents.clip.audio.iter().any(own);
        };
        let from = span.at as f64 / 1000.0;
        let long = contents.clip.scene(scene).map_or(0.0, |scene| scene.seconds);
        heard.iter().any(|(a, b)| *a < from + long - 0.05 && *b > from + 0.05)
    };
    contents.clip.scenes.iter().map(|scene| &*scene.id).filter(|id| voiced(id)).collect()
}

/// The module that holds the code of a scene under the label of its voice.
pub const LABELLED: &str = "label:scene";

/// Have a scene say that its voice is AI-generated, where it is, within `window`: what is seen of the
/// scene, as left, top, width and height.
/// The scene's own code is then the module [`LABELLED`].
pub fn label(
    drawn: &mut Drawn,
    contents: &Contents,
    scene: &str,
    font: &str,
    window: Option<[f64; 4]>,
) {
    const DRAWN: &str = "label:drawing";
    if !voiced(contents).contains(&scene) {
        return;
    }
    let all = [0.0, 0.0, f64::from(drawn.width), f64::from(drawn.height)];
    let [left, top, width, height] = window.unwrap_or(all);
    let look = json!({ "left": left, "top": top, "width": width, "height": height, "font": font });
    let code = format!(
        "import * as react from 'react';\nimport Scene from '{LABELLED}';\n\
         import {{ labelled }} from '{DRAWN}';\n\
         export default labelled(Scene, {look}, react);\n"
    );
    let scene = std::mem::replace(&mut drawn.code, code);
    drawn.modules.insert(LABELLED.into(), scene);
    drawn.modules.insert(DRAWN.into(), include_str!("../js/label.js").into());
}

/// What a kit has against the AI voice of a clip, as a sentence.
pub fn problem(clip: &Clip, kit: Option<&Kit>) -> Option<String> {
    let mut voices = clip.audio.iter().filter(|cue| generated(cue) && !cue.muted);
    let first = voices.next().filter(|_| rules(kit).is_err())?;
    Some(format!(
        "An AI voice speaks in this clip, in the sound `{}`, and the clip's kit does not turn it on.",
        first.id
    ))
}

/// What the script says in these scenes, or in all that play.
fn lines(contents: &Contents, scenes: &[String]) -> Result<Vec<(String, String)>, ToolError> {
    if let Some(id) = scenes.iter().find(|id| contents.clip.scene(id).is_none()) {
        return no_scene(&contents.clip, id);
    }
    let script = contents.files.get(SCRIPT).map_or("", String::as_str);
    let wanted = contents.clip.scenes.iter().filter(|scene| match scenes.is_empty() {
        true => !scene.hidden,
        false => scenes.contains(&scene.id),
    });
    let lines: Vec<_> = wanted
        .filter_map(|scene| Some((scene.id.clone(), narration(script, &scene.id)?)))
        .filter(|(_, words)| !words.trim().is_empty())
        .collect();
    match lines.is_empty() {
        true => err("Nothing is written to say there. Write the script first."),
        false => Ok(lines),
    }
}

/// Put what an AI voice said in place of the narration of its scenes.
fn put_takes(clip: &mut Clip, takes: &[Take]) {
    let spoken = |scene: &str| takes.iter().any(|take| take.scene == scene);
    // Narration of the whole clip goes only when every scene that plays has another.
    let whole = clip.scenes.iter().all(|scene| scene.hidden || spoken(&scene.id));
    clip.audio.retain(|cue| cue.kind != "narration" || !text(cue, "scene").map_or(whole, spoken));
    for take in takes {
        let id = fresh_id(&format!("voice-{}", take.scene), |id| {
            clip.audio.iter().any(|cue| cue.id == id)
        });
        let fields = json!({
            "src": take.src, "scene": take.scene, "out": take.seconds, GENERATED: true,
        });
        let Value::Object(extra) = fields else { unreachable!("it is an object") };
        clip.audio.push(Cue {
            id,
            kind: "narration".into(),
            muted: false,
            extra: Extra::from_iter(extra),
        });
    }
}

/// What the file of an AI voice says about itself, as a comment that programs for sound show.
const MARK: &[u8] = b"LIST\x20\0\0\0INFOICMT\x14\0\0\0AI-generated voice\0\0";

/// How long a file is that the AI voice made, in seconds, wherever it has come to be. Nothing for any other.
pub fn made(file: &Path) -> Option<f64> {
    let mut start = [0; 36 + MARK.len() + 8];
    std::fs::File::open(file).ok()?.read_exact(&mut start).ok()?;
    let [rate, size] = [28, start.len() - 4]
        .map(|at| start[at..at + 4].try_into().map(u32::from_le_bytes).unwrap_or_default());
    let whole = f64::from(size) / f64::from(rate.max(1));
    (start[36..].starts_with(MARK)).then_some((whole * 1000.0).floor() / 1000.0)
}

/// 16-bit samples of one channel as a WAV file, marked as an AI voice.
fn wav(samples: &[f32], rate: u32) -> Vec<u8> {
    let size = samples.len() as u32 * 2;
    let mut out = b"RIFF".to_vec();
    out.extend((36 + MARK.len() as u32 + size).to_le_bytes());
    out.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    out.extend([rate, rate * 2].map(u32::to_le_bytes).concat());
    out.extend(b"\x02\0\x10\0");
    out.extend(MARK);
    out.extend(b"data");
    out.extend(size.to_le_bytes());
    let whole = |sample: &f32| (sample.clamp(-1.0, 1.0) * 32767.0).round() as i16;
    out.extend(samples.iter().flat_map(|sample| whole(sample).to_le_bytes()));
    out
}

fn sentence(failed: &Failed) -> String {
    match failed {
        Failed::Stopped => "It was stopped.".into(),
        Failed::Because(why) => {
            let mut why = why.chars();
            let first = why.next().map(|c| c.to_uppercase().to_string()).unwrap_or_default();
            format!("{first}{}.", why.as_str().trim_end_matches('.'))
        }
    }
}

fn megabytes(bytes: u64) -> String {
    format!("{} MB", bytes.div_ceil(1_000_000))
}

/// What a task is about, once it can start.
pub enum Asked {
    Started(u64, Arc<Task>),
    /// It cannot without this model.
    Needs(&'static Model),
}

impl MotionModule {
    fn at(&self, path: &str) -> At {
        At { media: self.media.clone(), root: self.root.clone(), folder: self.root.join(path) }
    }

    /// Start to listen to the recordings of a clip.
    pub(crate) async fn listen(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        which: Which,
    ) -> Result<Asked, ToolError> {
        let live = self.open(engine, path).await?;
        let contents = self.store.contents(live.doc())?;
        if let Some(id) = which.scene.as_ref().filter(|id| contents.clip.scene(id).is_none()) {
            return no_scene(&contents.clip, id);
        }
        let spoken = which.language.as_deref().map(|it| it.split('-').next().unwrap_or(it));
        let spoken = spoken.map(str::to_ascii_lowercase);
        if let Some(language) = &which.language
            && !(is_language(language) && LANGUAGES.contains(&spoken.as_deref().unwrap_or("")))
        {
            return err(format!("The models do not know the language `{language}`."));
        }
        let model = match which.model.as_deref() {
            None => self.speech.ear(),
            Some(id) => match models::EARS.into_iter().find(|model| model.id == id) {
                Some(model) => model,
                None => return err(format!("There is no model `{id}` for captions.")),
            },
        };
        let (at, speech, asked) = (self.at(path), self.speech.clone(), which.clone());
        let found = blocking(move || {
            let mut files: Vec<String> = Vec::new();
            for cue in speaking(&contents, &at, &asked) {
                let src = text(&cue, "src").unwrap_or_default().to_string();
                if !files.contains(&src) {
                    files.push(src);
                }
            }
            let known = |src: &String| speech.known(model, spoken.as_deref(), &at, src).is_some();
            let ready = speech.has(model) || files.iter().all(known);
            (files, ready, at, spoken)
        });
        let (files, ready, at, spoken) = found.await?;
        if files.is_empty() {
            return err("There is no recording there in which somebody could speak.");
        }
        if !ready {
            return Ok(Asked::Needs(model));
        }
        let path = path.to_string();
        let (id, task) = self.speech.start(move |speech, task| {
            let _turn = speech.turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let mut ears = None;
            let mut all = HashMap::new();
            for (n, src) in files.iter().enumerate() {
                let mut go_on = |part| task.go_on((n as f64 + part) / files.len() as f64);
                if !go_on(0.0) {
                    return Err(Failed::Stopped);
                }
                let heard =
                    speech.listen(&mut ears, (model, spoken.as_deref()), &at, src, &mut go_on)?;
                all.insert(src.clone(), heard);
            }
            Ok(Made::Heard { path, which, all: Arc::new(all) })
        });
        Ok(Asked::Started(id, task))
    }

    /// What a task has made, for a page: captions by where the recordings are now.
    pub(crate) async fn made(&self, engine: &Arc<Engine>, made: Made) -> Result<Value, ToolError> {
        match made {
            Made::Model(id) => Ok(json!({ "model": id })),
            Made::Spoken(takes) => Ok(json!({ "takes": takes })),
            Made::Heard { path, which, all } => {
                let live = self.open(engine, &path).await?;
                let (contents, at) = (self.store.contents(live.doc())?, self.at(&path));
                let placed = blocking(move || place(&contents, &at, &which, &all));
                let Placed { language, captions, new } = placed.await?.map_err(ToolError::new)?;
                Ok(json!({ "language": language, "cues": captions, "new": new }))
            }
        }
    }

    /// Whether an AI voice may speak in a clip.
    async fn voice(&self, clip: &Clip) -> Result<Result<Rules, String>, ToolError> {
        let (kits, id) = (self.kits.clone(), clip.kit.clone());
        blocking(move || rules(kits.for_clip(&id).kit.as_ref())).await
    }

    /// Whether an AI voice may speak in a clip, for its page.
    pub(crate) async fn voice_is_on(&self, clip: &Clip) -> Result<bool, ToolError> {
        Ok(self.voice(clip).await?.is_ok())
    }

    /// For a page: the models, and why no AI voice speaks in this clip when none may.
    pub(crate) async fn speech_state(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<Value, ToolError> {
        let live = self.open(engine, path).await?;
        let voice = self.voice(&self.store.contents(live.doc())?.clip).await?;
        let speech = self.speech.clone();
        let mut state = blocking(move || speech.state()).await?;
        state["voice"] = match voice {
            Ok(_) => json!({ "on": true }),
            Err(why) => json!({ "on": false, "why": why }),
        };
        Ok(state)
    }

    /// Start to have an AI voice read the script.
    pub(crate) async fn speak(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        scenes: &[String],
    ) -> Result<Asked, ToolError> {
        let live = self.open(engine, path).await?;
        let contents = self.store.contents(live.doc())?;
        let rules = self.voice(&contents.clip).await?.map_err(ToolError::new)?;
        let lines = lines(&contents, scenes)?;
        if !self.speech.has(&models::VOICE) {
            return Ok(Asked::Needs(&models::VOICE));
        }
        let At { root, folder, .. } = self.at(path);
        let (id, task) = self.speech.start(move |speech, task| {
            let _turn = speech.turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let shelf = speech.shelf()?;
            let named = rules.speaker.as_deref();
            let speaker = SPEAKERS.iter().find(|(name, _)| Some(*name) == named);
            let (_, style) = speaker.unwrap_or(&SPEAKERS[0]);
            let file = |name| shelf.file(&models::VOICE, name);
            let voice = Voice::open(&file("model.onnx"), &file(style))?;
            if let Some((scene, _)) = lines.iter().find(|(_, words)| !voice.can_say(words)) {
                return Err(Failed::Because(format!(
                    "the script of the scene `{scene}` has no words that the voice can say, which are English ones"
                )));
            }
            let mut read = Vec::new();
            for (n, (scene, words)) in lines.iter().enumerate() {
                let part = |part: f64| (n as f64 + part) / lines.len() as f64;
                let speed = rules.speed.unwrap_or(1.0);
                read.push((scene, voice.read(words, speed, &mut |it| task.go_on(part(it)))?));
            }
            // Kept only when all of it was read, so that nothing is left over when it is stopped.
            let mut takes = Vec::new();
            for (scene, reading) in read {
                let sound = wav(&reading.samples, VOICE_RATE);
                let (src, about) = keep_take(&root, &folder, "voice", "voice.wav", &sound)
                    .map_err(|why| Failed::Because(why.trim_end_matches('.').into()))?;
                let seconds = (about.seconds * 1000.0).floor() / 1000.0;
                takes.push(Take { scene: scene.clone(), src, seconds, unsure: reading.unsure });
            }
            Ok(Made::Spoken(takes))
        });
        Ok(Asked::Started(id, task))
    }

    /// Wait for a task, and show that Claude is at it.
    async fn wait(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        doing: &str,
        task: &Task,
    ) -> Result<Made, ToolError> {
        let live = self.open(engine, path).await?;
        let mut said: Option<tokio::time::Instant> = None;
        loop {
            match task.result() {
                Some(Ok(made)) => return Ok(made),
                Some(Err(why)) => return err(sentence(&why)),
                None => {}
            }
            if said.is_none_or(|at| at.elapsed() > STILL_THERE) {
                let done = (task.done() * 100.0) as u32;
                self.presence.show(&live, &Work::on_clip(format!("{doing}, {done}% done")));
                said = Some(tokio::time::Instant::now());
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    /// Fetch the model that is missing when the person has agreed to it, or say what to ask them.
    async fn agreed(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        args: &Value,
        model: &'static Model,
    ) -> Result<(), ToolError> {
        if args["download"] != true {
            return err(format!(
                "This needs the speech model {} by {} ({}, licence {}), which is not on this machine. Nothing was downloaded. Ask the person whether you may download it from huggingface.co, and call this again with `download` once they say yes. They can also press “Get it” in the canvas.",
                model.name,
                model.maker,
                megabytes(model.bytes()),
                model.licence
            ));
        }
        let (_, task) = self.speech.fetch(model);
        let doing = format!("Downloading {}", model.name);
        self.wait(engine, path, &doing, &task).await.map(drop)
    }

    pub(crate) async fn caption_recordings(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let which = Which {
            scene: arg_opt_str(args, "scene").map(String::from),
            src: arg_opt_str(args, "src").map(String::from),
            language: arg_opt_str(args, "language").map(String::from),
            model: arg_opt_str(args, "model").map(String::from),
        };
        let task = match self.listen(engine, &path, which.clone()).await? {
            Asked::Started(_, task) => task,
            Asked::Needs(model) => {
                self.agreed(engine, &path, args, model).await?;
                match self.listen(engine, &path, which).await? {
                    Asked::Started(_, task) => task,
                    Asked::Needs(_) => return err("The model is not there any more."),
                }
            }
        };
        let made = self.wait(engine, &path, "Listening to the recordings", &task).await?;
        let Made::Heard { which, all, .. } = made else { unreachable!("it was listening") };
        let at = self.at(&path);
        let work = |_: &Clip| Work::on_clip("Writing captions");
        let make = move |to: &mut Contents| {
            let Placed { language, captions, new } =
                place(to, &at, &which, &all).map_err(ToolError::new)?;
            let script = subtitles(&captions, &to.clip, which.scene.as_deref());
            let said: Vec<_> = script.iter().map(|it| &*it.text).collect();
            let out = json!({ "language": language, "new": new, "captions": said });
            to.files.insert(captions_file(&language), write_captions(&captions, &to.clip));
            Ok(out)
        };
        let mut out = self.edit(engine, &path, work, make).await?;
        out["next"] = json!(
            "Read them for wrong names and numbers and correct those with set_captions. The person has still to check them."
        );
        Ok(ToolOutput::json(out))
    }

    pub(crate) async fn speak_script(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let scenes: Vec<String> =
            serde_json::from_value(args["scenes"].clone()).unwrap_or_default();
        let task = match self.speak(engine, &path, &scenes).await? {
            Asked::Started(_, task) => task,
            Asked::Needs(model) => {
                self.agreed(engine, &path, args, model).await?;
                match self.speak(engine, &path, &scenes).await? {
                    Asked::Started(_, task) => task,
                    Asked::Needs(_) => return err("The model is not there any more."),
                }
            }
        };
        let made = self.wait(engine, &path, "Reading the script aloud", &task).await?;
        let Made::Spoken(takes) = made else { unreachable!("it was speaking") };
        let work = |_: &Clip| Work::on_clip("Adding the narration");
        let make = move |to: &mut Contents| {
            put_takes(&mut to.clip, &takes);
            let long = takes.iter().filter_map(|take| {
                let scene = to.clip.scene(&take.scene)?;
                (take.seconds > scene.seconds + 0.05).then(|| {
                    format!(
                        "The voice in `{}` takes {:.1} s, and the scene plays {} s. Make the scene longer or the words shorter.",
                        take.scene, take.seconds, scene.seconds
                    )
                })
            });
            let long: Vec<_> = long.collect();
            let mut out = json!({ "narration": takes });
            if !long.is_empty() {
                out["problems"] = json!(long);
            }
            Ok(out)
        };
        Ok(ToolOutput::json(self.edit(engine, &path, work, make).await?))
    }
}

/// How far a task is, for a page.
pub(crate) fn progress(task: &Task) -> Value {
    let mut out = json!({ "done": task.done() });
    match task.result() {
        Some(Err(Failed::Stopped)) => out["stopped"] = json!(true),
        Some(Err(why)) => out["problem"] = json!(sentence(&why)),
        _ => {}
    }
    out
}

/// Why something with the models could not be done, for a page.
pub(crate) fn why(failed: &Failed) -> String {
    sentence(failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_of_an_ai_voice_says_so_and_plays() {
        let file = tempfile::Builder::new().suffix(".wav").tempfile().unwrap();
        std::fs::write(file.path(), wav(&[0.25; 24_000], 24_000)).unwrap();
        assert_eq!(made(file.path()), Some(1.0));
        let read = canvas_sound::read(file.path()).unwrap();
        // The mixer has 48,000 a second.
        assert!((47_000..49_000).contains(&read.len()), "{}", read.len());
    }
}
