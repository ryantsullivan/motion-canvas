//! The sound of a clip, mixed by canvas-sound: what the preview plays, what goes into a video, and
//! Claude's tool for it. `vendor/canvas-design/docs/SOUND.md` says what a cue means.

use std::collections::{BTreeMap, HashMap};
use std::io::{ErrorKind, Write as _};
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use canvas_sound::{EFFECTS, Event, Folder, KINDS, MUSIC, Problem, RATE, Timing, Track};
use clip_model::{Clip, Cue};
use serde::Serialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use tempfile::TempPath;

use crate::film::Shot;
use crate::footage;
use crate::live::Contents;
use crate::media::Media;
use crate::module::{MotionModule, clip_path};
use crate::presence::Work;
use crate::speech::{self, GENERATED};
use crate::store::inside;
use crate::suggest::Landing;
use crate::timeline::TRACKS;
use crate::tools::{blocking, err, fresh_id, path_schema};

/// The folder that recordings are kept in.
const MEDIA: &str = "media";
/// The kinds of file that a recording can be, by their ending.
const RECORDINGS: [&str; 10] =
    ["webm", "ogg", "opus", "mp4", "m4a", "mp3", "wav", "flac", "aac", "mov"];
/// How many times a second the loudness of a recording is told, for its picture and to find pauses.
pub const PEAKS: usize = 50;
/// How many seconds of mixed sound are kept, for a page to fetch.
const KEPT: usize = 600;

/// Every sound of a clip in the project `root` whose folder is `folder`, as the mixer takes them: those it lists, and what its
/// videos have.
pub fn cues(contents: &Contents, media: &Media, root: &Path, folder: &Path) -> Vec<Cue> {
    let films = footage::cues(contents, |src| {
        let file = footage::film_file(root, folder, src);
        file.and_then(|file| media.film(&file)).is_some_and(|film| film.sound)
    });
    contents.clip.audio.iter().cloned().chain(films).collect()
}

/// The mixed sound of a clip.
pub struct Mixed {
    /// Nothing when nothing sounds.
    pub track: Option<Track>,
    pub problems: Vec<Problem>,
    /// Whether a file could not be read, which can pass without a change to the clip.
    pub unread: bool,
}

/// Mix the sounds of a clip whose folder is `folder`, at `fps` frames a second.
pub fn mix(contents: &Contents, media: &Media, root: &Path, folder: &Path, fps: u32) -> Mixed {
    let cues: Vec<Value> =
        cues(contents, media, root, folder).iter().map(|cue| json!(cue)).collect();
    if cues.is_empty() {
        return Mixed { track: None, problems: Vec::new(), unread: false };
    }
    let clip = &contents.clip;
    let scenes = clip.spans(fps).into_iter().map(|span| canvas_sound::Scene {
        id: span.scene,
        start: span.start,
        frames: span.frames,
    });
    let hidden = clip.scenes.iter().filter(|scene| scene.hidden);
    let timing = Timing {
        fps,
        scenes: scenes.collect(),
        hidden: hidden.map(|scene| scene.id.clone()).collect(),
        moment: &|scene, element, event| moment(contents, scene, element, event),
    };
    let mut unread = false;
    let mixed = canvas_sound::mix(&cues, &timing, &mut |src| {
        let samples = read(media, root, folder, src).inspect_err(|_| unread = true)?;
        Ok(samples.to_vec())
    });
    Mixed { track: mixed.track, problems: mixed.problems, unread }
}

type Samples = Vec<[f32; 2]>;
type Stamp = (u64, Option<SystemTime>);

fn stamp(folder: &Path, src: &str) -> Stamp {
    let meta = std::fs::metadata(folder.join(src)).ok();
    (meta.as_ref().map_or(0, |meta| meta.len()), meta.and_then(|meta| meta.modified().ok()))
}

/// The recordings that were read last, the oldest first. Every change of a clip mixes it again, and
/// some kinds of file take seconds to read.
static READ: Mutex<Vec<(PathBuf, Stamp, Arc<Samples>)>> = Mutex::new(Vec::new());

/// A recording of the clip.
pub(crate) fn read(
    media: &Media,
    root: &Path,
    folder: &Path,
    src: &str,
) -> Result<Arc<Samples>, String> {
    let (path, stamp) = (folder.join(src), stamp(folder, src));
    let known = |all: &[(PathBuf, Stamp, Arc<Samples>)]| {
        let found = all.iter().find(|(other, was, _)| *other == path && *was == stamp);
        found.map(|(_, _, samples)| samples.clone())
    };
    if let Some(samples) = known(&READ.lock().unwrap()) {
        return Ok(samples);
    }
    let film = footage::own_film(root, folder, src);
    let heard = film.and_then(|file| media.sound(folder, src, &file));
    let samples = Arc::new(match heard {
        Some(Ok(copy)) => {
            canvas_sound::read(&copy).map_err(|why| format!("The sound of `{src}` {why}"))?
        }
        Some(Err(why)) => return Err(format!("The sound of `{src}` cannot be read: {why}.")),
        None => Folder::new(folder).read(src)?,
    });
    let mut all = READ.lock().unwrap();
    all.retain(|(other, ..)| *other != path);
    all.push((path, stamp, samples.clone()));
    let long = |all: &[(PathBuf, Stamp, Arc<Samples>)]| -> usize {
        all.iter().map(|(_, _, samples)| samples.len()).sum()
    };
    while all.len() > 1 && long(&all) > KEPT * RATE as usize {
        all.remove(0);
    }
    Ok(samples)
}

/// When something happens to an element, in seconds from the start of its scene.
pub(crate) fn moment(contents: &Contents, scene: &str, element: &str, event: Event) -> Option<f64> {
    let track = contents.timelines.get(scene)?.get(TRACKS)?.get(element)?;
    let part = match event {
        Event::Enter | Event::Landed => track.get("enter")?,
        Event::Exit | Event::Gone => track.get("exit")?,
    };
    let at = part["at"].as_f64()?;
    match event {
        Event::Enter | Event::Exit => Some(at),
        Event::Landed | Event::Gone => Some(at + part["dur"].as_f64()?),
    }
}

/// The sounds of a scene that count from something no longer there, as sentences. Unlike [`problems`],
/// it mixes nothing.
pub(crate) fn lost(contents: &Contents, scene: &str) -> Vec<String> {
    let lost = contents.clip.audio.iter().filter_map(|cue| {
        let json = json!(cue);
        let text = |field: &str| json.get(field).and_then(Value::as_str);
        let (element, event) = (text("element")?, text("event").unwrap_or("landed"));
        let at = serde_json::from_value(json!(event)).ok();
        let muted = json["muted"] == true;
        let there = at.and_then(|event| moment(contents, scene, element, event)).is_some();
        (text("scene") == Some(scene) && !muted && !there).then(|| {
            format!(
                "The sound `{}` does not play: it counts from when `{element}` does `{event}`, which the scene `{scene}` does not have.",
                cue.id
            )
        })
    });
    lost.collect()
}

/// What is wrong with the sounds of a clip, as sentences.
pub fn problems(contents: &Contents, media: &Media, root: &Path, folder: &Path) -> Vec<String> {
    let mut out =
        said(contents, &mix(contents, media, root, folder, contents.clip.fps.max(1)).problems);
    let length =
        |src: &str| Some(read(media, root, folder, src).ok()?.len() as f64 / f64::from(RATE));
    out.extend(voices(contents, length, |_| true));
    out
}

/// The same for the sounds of some scenes, with what keeps the whole clip from sounding.
pub(crate) fn problems_in(
    sounds: &Sounds,
    contents: &Contents,
    media: &Media,
    root: &Path,
    folder: &Path,
    of: impl Fn(Option<&str>) -> bool,
) -> Vec<String> {
    let all = cues(contents, media, root, folder);
    let own = |cue: &&Cue| of(json!(cue)["scene"].as_str());
    let own: Vec<_> = all.iter().filter(own).map(|cue| &*cue.id).collect();
    if own.is_empty() {
        return Vec::new();
    }
    // The page has mostly had it mixed already, and an export's check should not wait for that again.
    let mut found = sounds.mix(contents, &all, media, root, folder).1.problems.clone();
    found.retain(|problem| problem.cue.is_empty() || own.contains(&&*problem.cue));
    let mut out = said(contents, &found);
    let length = |src: &str| Some(sounds.recording(media, root, folder, src)?.seconds);
    out.extend(voices(contents, length, |id| own.contains(&id)));
    out
}

/// How long after its scene a voice can end before that is worth a word, in seconds.
const LATE: f64 = 0.3;

/// Narration that goes on when its scene has ended, as sentences. Of the last scene, the mix says it.
fn voices(
    contents: &Contents,
    length: impl Fn(&str) -> Option<f64>,
    of: impl Fn(&str) -> bool,
) -> Vec<String> {
    let scenes: Vec<_> = contents.clip.scenes.iter().filter(|scene| !scene.hidden).collect();
    let late = |cue: &Cue| {
        let number = |name: &str| cue.extra.get(name).and_then(Value::as_f64);
        let text = |name: &str| cue.extra.get(name).and_then(Value::as_str);
        if cue.kind != "narration" || cue.muted || text("element").is_some() || !of(&cue.id) {
            return None;
        }
        let at = scenes.iter().position(|s| Some(&*s.id) == text("scene"))?;
        let scene = scenes[at];
        scenes.get(at + 1)?;
        let all = length(text("src")?)?;
        let part = number("out").unwrap_or(all).min(all) - number("in").unwrap_or(0.0);
        let part = number("seconds").map_or(part, |most| part.min(most));
        let late = number("at").unwrap_or(0.0) + part - scene.seconds;
        (late > LATE).then(|| {
            format!(
                "The narration `{}` goes on for {late:.1} s after its scene `{}` ends. Make the scene longer or say less.",
                cue.id, scene.id
            )
        })
    };
    contents.clip.audio.iter().filter_map(late).collect()
}

fn said(contents: &Contents, problems: &[Problem]) -> Vec<String> {
    let say = |problem: &Problem| {
        let ours = contents.clip.audio.iter().any(|cue| cue.id == problem.cue);
        match &*problem.cue {
            "" => problem.message.clone(),
            cue if ours => format!("The sound `{cue}`: {}", problem.message),
            _ => format!("The sound of a video: {}", problem.message),
        }
    };
    let mut out: Vec<_> = problems.iter().map(say).collect();
    // A video that is split has the same thing wrong with each part.
    out.dedup();
    out
}

/// The sound of a video that is being made.
pub struct Heard {
    /// A WAV file as long as the video's frames, which is gone when this is dropped.
    pub file: Option<TempPath>,
    /// What is not heard as the clip has it, as sentences.
    pub notes: Vec<String>,
}

/// The sound of some frames of the clip, or of one scene when it is named, counted at `fps`. A scene
/// sounds as it does in the clip, and one that is left out of the clip as it would there.
pub(crate) fn for_film(shot: &Shot, scene: Option<&str>, fps: u32, frames: Range<u64>) -> Heard {
    let mut contents = shot.contents.clone();
    if let Some(scene) = contents.clip.scenes.iter_mut().find(|s| Some(&*s.id) == scene) {
        scene.hidden = false;
    }
    let first = scene.and_then(|scene| {
        contents.clip.spans(fps).into_iter().find(|span| span.scene == scene).map(|span| span.start)
    });
    let Mixed { track, problems, .. } = mix(&contents, &shot.media, &shot.root, &shot.folder, fps);
    let mut notes = said(&contents, &problems);
    let Some(track) = track else { return Heard { file: None, notes } };
    let part = track.part(first.unwrap_or(0) + frames.start, frames.end - frames.start);
    let file = tempfile::Builder::new().prefix("motion-canvas-").suffix(".wav").tempfile();
    let written = file.and_then(|mut file| {
        file.write_all(&part.to_wav())?;
        // Closed, since Windows may not let another program read a file that is open here.
        Ok(file.into_temp_path())
    });
    let file = written.map_err(|e| notes.push(format!("The video has no sound: {e}."))).ok();
    Heard { file, notes }
}

/// A recording, for the page.
#[derive(Debug, Serialize)]
pub struct Recording {
    pub seconds: f64,
    /// How loud it is, [`PEAKS`] times a second, from 0 to 100.
    pub peaks: Vec<u8>,
}

impl Recording {
    fn of(samples: &[[f32; 2]]) -> Self {
        let loudest = |part: &[[f32; 2]]| {
            let peak = part.iter().flatten().fold(0.0f32, |peak, sample| peak.max(sample.abs()));
            (peak.min(1.0) * 100.0).round() as u8
        };
        Self {
            seconds: samples.len() as f64 / f64::from(RATE),
            peaks: samples.chunks(RATE as usize / PEAKS).map(loudest).collect(),
        }
    }
}

/// What was mixed and read for the pages.
#[derive(Default)]
pub struct Sounds {
    /// The oldest first.
    mixes: Mutex<Vec<(String, Arc<Mixed>)>>,
    /// Held while something is mixed, so that two that need the same sound do not both mix it.
    mixing: Mutex<()>,
    recordings: Mutex<HashMap<(String, Stamp), Arc<Recording>>>,
}

impl Sounds {
    /// The mix that a page asked for before.
    pub fn mixed(&self, key: &str) -> Option<Arc<Mixed>> {
        let mixes = self.mixes.lock().unwrap();
        mixes.iter().find(|(other, _)| other == key).map(|(_, mixed)| mixed.clone())
    }

    fn keep(&self, key: &str, mixed: Arc<Mixed>) {
        let mut mixes = self.mixes.lock().unwrap();
        mixes.retain(|(other, _)| other != key);
        mixes.push((key.into(), mixed));
        let long = |mixes: &[(String, Arc<Mixed>)]| -> usize {
            let tracks = mixes.iter().filter_map(|(_, mixed)| mixed.track.as_ref());
            tracks.map(|track| track.samples.len()).sum()
        };
        while mixes.len() > 1 && (long(&mixes) > KEPT * RATE as usize || mixes.len() > 100) {
            mixes.remove(0);
        }
    }

    fn recording(
        &self,
        media: &Media,
        root: &Path,
        folder: &Path,
        src: &str,
    ) -> Option<Arc<Recording>> {
        let key = (folder.join(src).to_string_lossy().into_owned(), stamp(folder, src));
        if let Some(known) = self.recordings.lock().unwrap().get(&key) {
            return Some(known.clone());
        }
        let read = Arc::new(Recording::of(&read(media, root, folder, src).ok()?));
        let mut known = self.recordings.lock().unwrap();
        // Only the newest state of a file is of use.
        known.retain(|(path, _), _| *path != key.0);
        known.insert(key, read.clone());
        Some(read)
    }

    /// The mix of a clip whose sounds are `cues`, and its key. Nothing is mixed again that is still there,
    /// unless a file could not be read then.
    fn mix(
        &self,
        contents: &Contents,
        cues: &[Cue],
        media: &Media,
        root: &Path,
        folder: &Path,
    ) -> (String, Arc<Mixed>) {
        let Clip { fps, scenes, .. } = &contents.clip;
        let scenes: Vec<_> = scenes.iter().map(|s| (&s.id, s.seconds, s.hidden)).collect();
        let files = cues.iter().filter_map(|cue| cue.extra.get("src")?.as_str());
        let files: Vec<_> = files.map(|src| format!("{:?}", stamp(folder, src))).collect();
        let mut about = json!([folder, fps, scenes, cues, contents.timelines, files]);
        // A page has the fields of its timelines in another order than the files do.
        about.sort_all_objects();
        let key = Sha256::digest(about.to_string());
        let key: String = key.iter().take(16).map(|byte| format!("{byte:02x}")).collect();
        let whole = || self.mixed(&key).filter(|mixed| !mixed.unread);
        let mixed = whole().unwrap_or_else(|| {
            let _alone = self.mixing.lock().unwrap_or_else(PoisonError::into_inner);
            if let Some(mixed) = whole() {
                return mixed;
            }
            let mixed = Arc::new(mix(contents, media, root, folder, (*fps).max(1)));
            self.keep(&key, mixed.clone());
            mixed
        });
        (key, mixed)
    }

    /// Mix a clip as a page has it, and say what to fetch the sound by.
    pub fn for_page(
        &self,
        contents: &Contents,
        media: &Media,
        root: &Path,
        folder: &Path,
    ) -> Value {
        let cues = cues(contents, media, root, folder);
        let mut recordings = BTreeMap::new();
        let mut lengths = Map::new();
        // The page draws no picture of a video's sound, so only the clip's own are measured.
        for cue in &contents.clip.audio {
            let text = |field: &str| cue.extra.get(field).and_then(Value::as_str);
            if let Some(src) = text("src")
                && let Some(recording) = self.recording(media, root, folder, src)
            {
                recordings.insert(src.to_string(), recording);
            }
            let seconds = cue.extra.get("seconds").and_then(Value::as_f64);
            if cue.kind == "effect"
                && let Some(sound) = canvas_sound::effect(text("preset").unwrap_or(""), seconds)
            {
                lengths.insert(cue.id.clone(), json!(sound.len() as f64 / f64::from(RATE)));
            }
        }
        let (key, mixed) = self.mix(contents, &cues, media, root, folder);
        let told = |p: &Problem| json!({ "cue": p.cue, "message": p.message });
        json!({
            "key": mixed.track.is_some().then_some(key),
            "problems": mixed.problems.iter().map(told).collect::<Vec<_>>(),
            "recordings": recordings,
            "lengths": lengths,
        })
    }
}

/// Keep a recording in the clip's `media` folder as `kind`, with a number where it needs one, when it is one that can be
/// played. `name` says what kind of file it is. Answers with its path in the clip's folder.
pub fn keep_take(
    root: &Path,
    folder: &Path,
    kind: &str,
    name: &str,
    bytes: &[u8],
) -> Result<(String, Recording), String> {
    let ending = name.rsplit_once('.').map(|(_, ending)| ending.to_ascii_lowercase());
    let ending = ending.filter(|ending| RECORDINGS.contains(&&**ending)).ok_or_else(|| {
        format!("Choose a sound file: {}.", RECORDINGS.map(|e| e.to_uppercase()).join(", "))
    })?;
    let media = folder.join(MEDIA);
    if !inside(root, &media) {
        return Err(format!("The clip's `{MEDIA}` folder leads outside the project."));
    }
    let failed = |e: std::io::Error| format!("The recording could not be saved: {e}.");
    std::fs::create_dir_all(&media).map_err(failed)?;
    // Written under another name until it is known to be one, so no clip ever finds half of it.
    let part = tempfile::Builder::new()
        .prefix(".take-")
        .suffix(&format!(".{ending}"))
        .tempfile_in(&media)
        .and_then(|mut file| {
            file.write_all(bytes)?;
            Ok(file.into_temp_path())
        })
        .map_err(failed)?;
    let read = canvas_sound::read(&part);
    let read = read.map_err(|why| format!("The recording cannot be used. It {why}"))?;
    let mut part = part;
    // A file of the person's keeps its name. Takes are counted from the first.
    let taken = ["narration", "voice", "recording"].contains(&kind);
    for n in usize::from(taken).. {
        let stem = if n == 0 { kind.to_string() } else { format!("{kind}-{n}") };
        let name = format!("{stem}.{ending}");
        // The same file given again is the one that is there.
        if !taken && std::fs::read(media.join(&name)).is_ok_and(|there| there == bytes) {
            return Ok((format!("{MEDIA}/{name}"), Recording::of(&read)));
        }
        // A take is never written over, also not one of another kind with the same number.
        if RECORDINGS.iter().any(|e| media.join(format!("{stem}.{e}")).exists()) {
            continue;
        }
        match part.persist_noclobber(media.join(&name)) {
            Ok(()) => return Ok((format!("{MEDIA}/{name}"), Recording::of(&read))),
            Err(e) if e.error.kind() == ErrorKind::AlreadyExists => part = e.path,
            Err(e) => return Err(failed(e.error)),
        }
    }
    unreachable!("numbers never end")
}

pub fn specs() -> Vec<ToolSpec> {
    let mut presets = MUSIC.to_vec();
    presets.extend(EFFECTS);
    let number = |about: &str| json!({ "type": "number", "description": about });
    let mut cue = json!({
        "type": "object",
        "properties": {
            "id": { "type": "string", "description": "Lowercase letters, digits and hyphens. Made up when missing." },
            "kind": { "enum": KINDS, "description": "`music` and `effect` are made from code. `narration` and `media` play a file of the clip." },
            "preset": { "enum": presets, "description": format!("Music: {}. Effects: {}.", MUSIC.join(", "), EFFECTS.join(", ")) },
            "tempo": number("For music: beats a minute, 40 to 220."),
            "key": { "type": "string", "description": "For music, such as `C`, `F#` or `A minor`." },
            "seed": { "type": "integer", "minimum": 0, "description": "For music: another number is another tune in the same style." },
            "src": { "type": "string", "description": "For narration and media: the file, by its path in the clip's folder, such as `media/voice.wav`." },
            "in": number("Where in the file it starts, in seconds."),
            "out": number("Where in the file it ends, in seconds."),
            "scene": { "type": "string", "description": "The scene that `at` counts from. The start of the clip when missing." },
            "element": { "type": "string", "description": "An element of that scene that `at` counts from, so that the sound stays with it." },
            "event": { "enum": ["enter", "landed", "exit", "gone"], "description": "What the element does then: it starts to arrive, has arrived (when missing), starts to leave, or has left. A chart or a diagram that builds part by part `landed` with its first part: add to `at` for a later one." },
            "at": number("Seconds after that. Below 0 is earlier: a `rise` of 2 seconds starts at -2 to end on the moment."),
            "seconds": number("How long it sounds. Music plays to the end of the clip when missing."),
            "gain": number("Decibels louder or softer than usual, -60 to 12."),
            "fadeIn": number("Seconds."),
            "fadeOut": number("Seconds."),
            "duck": number("For music and media: how many decibels it goes down while someone speaks. 12 for music when missing."),
            "muted": { "type": "boolean" }
        }
    });
    let mut add = cue.clone();
    add["required"] = json!(["kind"]);
    cue["required"] = json!(["id"]);
    vec![ToolSpec::new(
        "set_audio",
        "Add, change, mute or take away the sounds of a clip: music and effects that are made from code, narration, and other recordings. The outline lists them under `audio`. It is one step of undo.",
        json!({
            "type": "object",
            "properties": {
                "path": path_schema(),
                "add": { "type": "array", "items": add },
                "change": { "type": "array", "items": cue, "description": "Sounds by `id`. Give only what changes; null takes a field away." },
                "remove": { "type": "array", "items": { "type": "string" }, "description": "Ids of sounds. Their files stay." }
            },
            "required": ["path"]
        }),
    )]
}

/// Change the sounds of a clip as a call of `set_audio` says. Answers with the ids that it was about.
fn set_audio(clip: &mut Clip, folder: &Path, args: &Value) -> Result<Vec<String>, ToolError> {
    let list = |key: &str| args[key].as_array().into_iter().flatten();
    if ["add", "change", "remove"].iter().all(|key| list(key).next().is_none()) {
        return err("Say what to do with the sounds: `add`, `change` or `remove`.");
    }
    let none = |clip: &Clip, id: &str| {
        let ids: Vec<_> = clip.audio.iter().map(|cue| format!("`{}`", cue.id)).collect();
        err(match ids.is_empty() {
            true => format!("There is no sound `{id}`. The clip has no sounds yet."),
            false => format!("There is no sound `{id}`. The clip has {}.", ids.join(", ")),
        })
    };
    let mut touched = Vec::new();
    for id in list("remove").filter_map(Value::as_str) {
        let was = clip.audio.len();
        clip.audio.retain(|cue| cue.id != id);
        if clip.audio.len() == was {
            return none(clip, id);
        }
    }
    let read = |json: Value| -> Result<Cue, ToolError> {
        serde_json::from_value(json)
            .map_err(|e| ToolError::new(format!("The sound is not right: {e}.")))
    };
    for change in list("change") {
        let id = arg_str(change, "id")?;
        let Some(cue) = clip.audio.iter_mut().find(|cue| cue.id == id) else {
            return none(clip, id);
        };
        let Value::Object(mut json) = json!(cue) else { unreachable!("a cue is an object") };
        for (field, value) in change.as_object().into_iter().flatten() {
            if field == GENERATED {
                return err(
                    "Whether a voice is AI-generated is not for you to say: leave `generated` out.",
                );
            }
            match value {
                Value::Null => drop(json.shift_remove(field)),
                value => drop(json.insert(field.clone(), value.clone())),
            }
        }
        // Another file is another voice, and what was cut from the old one says nothing about it.
        if let Some(src) = arg_opt_str(change, "src") {
            json.shift_remove(GENERATED);
            if cue.extra.get("src").and_then(Value::as_str) != Some(src) {
                for cut in ["in", "out"].into_iter().filter(|cut| change[cut].is_null()) {
                    json.shift_remove(cut);
                }
            }
        }
        let src = json.get("src").and_then(Value::as_str);
        if let Some(seconds) = src.and_then(|src| speech::made(&folder.join(src))) {
            json.insert(GENERATED.into(), json!(true));
            json.entry("out").or_insert(json!(seconds));
        }
        *cue = read(Value::Object(json))?;
        touched.push(id.to_string());
    }
    for add in list("add") {
        let kind = arg_str(add, "kind")?;
        let taken = |id: &str| clip.audio.iter().any(|cue| cue.id == id);
        let id = match arg_opt_str(add, "id") {
            Some(id) => id.to_string(),
            None => fresh_id(arg_opt_str(add, "preset").unwrap_or(kind), taken),
        };
        let mut json = json!({ "id": id });
        let given = add.as_object().into_iter().flatten().filter(|(_, value)| !value.is_null());
        given.for_each(|(field, value)| json[field] = value.clone());
        json["id"] = json!(id);
        // The file of an AI voice stays one, also when it is taken out and put in again.
        if let Some(seconds) =
            arg_opt_str(add, "src").and_then(|src| speech::made(&folder.join(src)))
        {
            json[GENERATED] = json!(true);
            // So that the picture says so for just as long.
            if json.get("out").is_none() {
                json["out"] = json!(seconds);
            }
        }
        clip.audio.push(read(json)?);
        touched.push(id);
    }
    // As the file is read, so ids are held to the same rules.
    *clip = Clip::from_json(json!(clip)).map_err(|e| ToolError::new(format!("The clip {e}.")))?;
    Ok(touched)
}

impl MotionModule {
    pub(crate) async fn set_audio(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let live = self.open(engine, &path).await?;
        // With the suggestion that this changes, if it does.
        let contents = Landing::current().start(&self.store.contents(live.doc())?);
        let (mut contents, args) = (contents?, args.clone());
        let (root, media) = (self.root.clone(), self.media.clone());
        let folder = root.join(&path);
        let (given, there) = (args.clone(), folder.clone());
        // Heard first, so that a sound that would not play is not written down.
        let mixed = blocking(move || {
            let touched = set_audio(&mut contents.clip, &folder, &given)?;
            let problems =
                mix(&contents, &media, &root, &folder, contents.clip.fps.max(1)).problems;
            // One that is cut off at the end of the clip still plays.
            let silent =
                |p: &&Problem| touched.contains(&p.cue) && !p.message.starts_with("The clip ends");
            // All of them, so that one more call is enough.
            let wrong = problems.iter().filter(silent).map(|problem| {
                format!("The sound `{}` would not play. {}", problem.cue, problem.message)
            });
            let wrong: Vec<_> = wrong.collect();
            match wrong.is_empty() {
                true => Ok(said(&contents, &problems)),
                false => err(format!("Nothing was changed. {}", wrong.join(" "))),
            }
        });
        let problems = mixed.await??;
        let work = |_: &Clip| Work::on_clip("Changing the sound");
        let audio = self.edit(engine, &path, work, move |to| {
            set_audio(&mut to.clip, &there, &args)?;
            Ok(json!(to.clip.audio))
        });
        let mut out = json!({ "audio": audio.await? });
        if !problems.is_empty() {
            out["problems"] = json!(problems);
        }
        Ok(ToolOutput::json(out))
    }
}
