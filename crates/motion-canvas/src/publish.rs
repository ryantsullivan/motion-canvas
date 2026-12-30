//! Published versions of a clip: the video with its poster, captions and transcript, in a folder that
//! never changes again. Docs, decks and designs show one of them (`embed.rs`).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use canvas_engine::docs::ORIGIN_DISK;
use canvas_engine::tools::arg_str;
use canvas_engine::yrs::{Any, Doc, Map, Out, ReadTxn, Transact, WriteTxn};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec, doc_key};
use canvas_motion::Renderer;
use clip_model::{
    Captions, Chapter, Extra, FORMAT, PUBLISHED, PublishedFile, SCRIPT, SOUND, VERSION_FILE,
    Version, narration, version_name, version_number,
};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::captions::{self, Show};
use crate::export::{Format, Job, Order, write};
use crate::film::Shot;
use crate::footage;
use crate::machine;
use crate::module::{KIND, MotionModule, clip_path};
use crate::presence::Work;
use crate::sound;
use crate::store::inside;
use crate::tools::{blocking, err, path_schema};

/// The map of the live document with the versions that are there, by their names. It is read from the
/// folder and never saved, so that what shows the clip notices a new version.
pub const MAP: &str = PUBLISHED;

/// How often the tool tells the pages that Claude still waits for the video.
const STILL_THERE: Duration = Duration::from_secs(10);

/// Up to which number a version that is gone is noticed at once.
const MOST_WATCHED: u32 = 500;

pub fn specs() -> Vec<ToolSpec> {
    vec![ToolSpec::new(
        "publish",
        "Publish the clip as it is now, for docs, decks and designs to show. Each time makes a new numbered version in the clip's `published/` folder, and what shows an earlier one stays on it until somebody accepts the newer one. To put the clip somewhere, use `embed` of the answer in that canvas's tools. Publish when the person asks for it or wants the clip in a doc, a deck or a design. For a video file to send, use export.",
        json!({ "type": "object", "properties": { "path": path_schema() }, "required": ["path"] }),
    )]
}

/// A version that was made, or that was there already.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Made {
    #[serde(flatten)]
    pub version: Version,
    /// Nothing had changed since this version, so there is no new one.
    pub unchanged: bool,
    /// What the video does not show, as sentences.
    pub notes: Vec<String>,
}

/// A version that is being made, or was.
pub struct Publishing {
    /// One for each file that is drawn.
    jobs: [Job; 3],
    /// How many frames all of them draw.
    total: AtomicU64,
    stopped: AtomicBool,
    result: Mutex<Option<Result<Made, String>>>,
}

impl Publishing {
    fn new() -> Self {
        Self {
            jobs: [Job::new(), Job::new(), Job::new()],
            total: AtomicU64::new(0),
            stopped: AtomicBool::new(false),
            result: Mutex::default(),
        }
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::Relaxed);
        self.jobs.iter().for_each(Job::stop);
    }

    /// For a page: how far it is, and the version or why there is none.
    pub fn state(&self) -> Value {
        let done = self.jobs.iter().filter_map(|job| job.state()["done"].as_u64());
        let mut out =
            json!({ "done": done.sum::<u64>(), "total": self.total.load(Ordering::Relaxed) });
        match &*self.result.lock().unwrap() {
            None => {}
            Some(Ok(made)) => out["made"] = json!(made),
            Some(Err(why)) => out["problem"] = json!(why),
        }
        out
    }
}

/// The versions that are being made, for all clips.
#[derive(Default)]
pub struct Publisher(Mutex<(u64, HashMap<u64, Arc<Publishing>>)>);

impl Publisher {
    pub fn get(&self, id: u64) -> Option<Arc<Publishing>> {
        self.0.lock().unwrap().1.get(&id).cloned()
    }

    /// Stop every one, and say whether one is still at it.
    pub(crate) fn halt(&self) -> bool {
        let all = self.0.lock().unwrap();
        let going = all.1.values().filter(|one| one.result.lock().unwrap().is_none());
        going.map(|one| one.stop()).count() > 0
    }

    fn start(&self) -> (u64, Arc<Publishing>) {
        let new = Arc::new(Publishing::new());
        let mut all = self.0.lock().unwrap();
        all.0 += 1;
        let id = all.0;
        all.1.retain(|old, one| one.result.lock().unwrap().is_none() || old + 20 > id);
        all.1.insert(id, new.clone());
        (id, new)
    }
}

impl MotionModule {
    pub(crate) async fn publish(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let live = self.open(engine, &path).await?;
        let (_, publishing) = self.start_publishing(engine, &path).await?;
        let mut said: Option<tokio::time::Instant> = None;
        let made = loop {
            if let Some(result) = publishing.result.lock().unwrap().clone() {
                break result;
            }
            if said.is_none_or(|at| at.elapsed() > STILL_THERE) {
                self.presence.show(&live, &Work::on_clip("Publishing the clip"));
                said = Some(tokio::time::Instant::now());
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        };
        let made = match made {
            Ok(made) => made,
            Err(why) => return err(why),
        };
        self.presence.show(&live, &Work::on_clip("Published the clip"));
        let name = version_name(made.version.version);
        let mut out = json!(made);
        out["folder"] = json!(format!("{path}/{PUBLISHED}/{name}"));
        out["embed"] = json!({ "kind": KIND, "src": path, "view": name });
        Ok(ToolOutput::json(out))
    }

    /// Start to make a version of the clip as it is now.
    pub(crate) async fn start_publishing(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<(u64, Arc<Publishing>), ToolError> {
        let shot = self.shot(engine, path).await?;
        let (id, publishing) = self.publisher.start();
        let (films, renderer, mine) =
            (self.films.clone(), self.renderer.clone(), publishing.clone());
        let (engine, path, root) = (engine.clone(), path.to_string(), self.root.clone());
        tokio::task::spawn_blocking(move || {
            // A panic still ends the wait.
            let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                // One at a time, so two never take the same number.
                let _turn = films.turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                shot.still_there()?;
                make(&shot, &renderer, &mine)
            }));
            let made = made.unwrap_or_else(|_| Err("Publishing stopped unexpectedly.".into()));
            // An export has the same words for it.
            let made = made.map_err(|why| why.replace("export again", "publish again"));
            let made = match made {
                Err(_) if mine.stopped.load(Ordering::Relaxed) => {
                    Err("Publishing was stopped.".into())
                }
                made => made,
            };
            if let Some(live) = engine.docs.get(&doc_key(KIND, &path)) {
                show(live.doc(), &root, &root.join(&path));
            }
            *mine.result.lock().unwrap() = Some(made);
        });
        Ok((id, publishing))
    }

    /// The versions of a clip for a page, newest first, and whether the clip has changed since the
    /// newest. That is null while the clip cannot be drawn. `fuller` says that the newest lacks
    /// something that can be made now.
    pub(crate) async fn published(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<Value, ToolError> {
        let shot = self.shot(engine, path).await?;
        blocking(move || {
            let versions = versions(&shot.root, &shot.folder);
            let changed = match (versions.first(), made_from(&shot)) {
                (Some(newest), Ok(now)) => json!(newest.made_from != now),
                _ => Value::Null,
            };
            let fuller = versions.first().is_some_and(fuller_now);
            json!({ "versions": versions, "changed": changed, "fuller": fuller })
        })
        .await
    }
}

/// The versions in a clip's folder, newest first. One that is not whole is not there.
pub fn versions(root: &Path, folder: &Path) -> Vec<Version> {
    let numbers = numbers(folder).into_iter();
    let mut found: Vec<Version> =
        numbers.filter_map(|number| read_version(root, folder, number)).collect();
    found.sort_by_key(|version| std::cmp::Reverse(version.version));
    found
}

/// The numbers that are taken, also by a folder whose version is not whole.
fn numbers(folder: &Path) -> Vec<u32> {
    let entries = std::fs::read_dir(folder.join(PUBLISHED)).into_iter().flatten().flatten();
    entries.filter_map(|entry| version_number(entry.file_name().to_str()?)).collect()
}

/// The files that tell when a version comes or goes. The videos are not among them, since each is read
/// whole when it changes. A version that is gone, or that comes next, is only noticed when it is named.
pub(crate) fn watched(folder: &Path) -> Vec<PathBuf> {
    let there = numbers(folder);
    // A folder can have any number in its name.
    let near = 1..=there.iter().max().map_or(0, |last| (*last).min(MOST_WATCHED)) + 1;
    let all: BTreeSet<u32> = there.into_iter().chain(near).collect();
    let file = |number| folder.join(PUBLISHED).join(version_name(number)).join(VERSION_FILE);
    all.into_iter().map(file).collect()
}

/// One version, when it is whole. A link that leads out of the project makes it none, for whoever asks.
pub fn read_version(root: &Path, folder: &Path, number: u32) -> Option<Version> {
    let at = folder.join(PUBLISHED).join(version_name(number));
    let about = at.join(VERSION_FILE);
    if !inside(root, &about) {
        return None;
    }
    let version: Version = serde_json::from_slice(&std::fs::read(about).ok()?).ok()?;
    // The file can come from anyone, and its names lead to files that a page is given.
    let plain = |name: &str| {
        !name.starts_with('.') && !name.contains(['/', '\\', ':']) && name != VERSION_FILE
    };
    let whole = version.format == FORMAT
        && version.version == number
        && version.files().all(|file| {
            let there = at.join(&file.file);
            plain(&file.file) && there.is_file() && inside(root, &there)
        });
    whole.then_some(version)
}

/// Bring the names of the versions in the folder into the live document.
pub(crate) fn show(doc: &Doc, root: &Path, folder: &Path) {
    let there: BTreeMap<String, String> = versions(root, folder)
        .into_iter()
        .map(|v| (version_name(v.version), json!({ "published": v.published }).to_string()))
        .collect();
    let shown = {
        let txn = doc.transact();
        let map = txn.get_map(MAP);
        let entries = map.iter().flat_map(|map| map.iter(&txn));
        let texts = entries.filter_map(|(name, value)| match value {
            Out::Any(Any::String(text)) => Some((name.to_string(), text.to_string())),
            _ => None,
        });
        texts.collect::<BTreeMap<_, _>>()
    };
    if shown == there {
        return;
    }
    let mut txn = doc.transact_mut_with(ORIGIN_DISK);
    let map = txn.get_or_insert_map(MAP);
    for name in shown.keys().filter(|name| !there.contains_key(*name)) {
        map.remove(&mut txn, name);
    }
    for (name, text) in there {
        if shown.get(&name) != Some(&text) {
            map.insert(&mut txn, name, text);
        }
    }
}

/// Names everything that the video, the captions and the transcript are made from.
fn made_from(shot: &Shot) -> Result<String, String> {
    let clip = &shot.contents.clip;
    let mut hash = Sha256::new();
    let mut add = |part: &[u8]| {
        hash.update((part.len() as u64).to_le_bytes());
        hash.update(part);
    };
    add(json!([clip.title, clip.claim, clip.fps, clip.audio]).to_string().as_bytes());
    for scene in clip.scenes.iter().filter(|scene| !scene.hidden) {
        add(json!([scene.id, scene.name, scene.seconds]).to_string().as_bytes());
        add(&serde_json::to_vec(&shot.ready(scene)?).map_err(|e| e.to_string())?);
    }
    add(transcript(shot).as_bytes());
    for (language, text) in captions(shot) {
        add(language.as_bytes());
        add(text.as_bytes());
    }
    // A recording can be replaced by another under its name.
    for cue in clip.audio.iter().filter(|cue| !cue.muted) {
        let file = cue.extra.get("src").and_then(Value::as_str).map(|src| shot.folder.join(src));
        let file = file.filter(|file| inside(&shot.root, file));
        add(&file.and_then(|file| std::fs::read(file).ok()).unwrap_or_default());
    }
    let shown = clip.scenes.iter().filter(|scene| !scene.hidden);
    let films: BTreeSet<_> = shown
        .flat_map(|scene| footage::pieces(&shot.contents, &scene.id))
        .map(|(_, piece)| piece.src)
        .collect();
    for src in films {
        let file = footage::film_file(&shot.root, &shot.folder, &src);
        add(&file.and_then(|file| ends_of(&file).ok()).unwrap_or_default());
    }
    Ok(hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
}

/// The length of a file with its first and last part, which tell a film from any other without reading
/// all of it.
fn ends_of(file: &Path) -> std::io::Result<Vec<u8>> {
    const PART: u64 = 1 << 20;
    let mut file = File::open(file)?;
    let length = file.metadata()?.len();
    let mut out = length.to_le_bytes().to_vec();
    file.by_ref().take(PART).read_to_end(&mut out)?;
    file.seek(SeekFrom::Start(length.saturating_sub(PART).max(PART.min(length))))?;
    file.take(PART).read_to_end(&mut out)?;
    Ok(out)
}

fn make(shot: &Shot, renderer: &Renderer, publishing: &Publishing) -> Result<Made, String> {
    let there = versions(&shot.root, &shot.folder);
    // A clip that cannot be drawn fails below, with a sentence for the person.
    let from = made_from(shot).unwrap_or_default();
    if let Some(newest) =
        there.into_iter().next().filter(|newest| newest.made_from == from && !fuller_now(newest))
    {
        return Ok(Made { version: newest, unchanged: true, notes: Vec::new() });
    }
    // A folder whose version is not whole still has its number.
    let number = numbers(&shot.folder).into_iter().max().unwrap_or(0) + 1;
    // Everything goes into a folder beside it first, so that a version is there whole or not at all.
    let part = Part(shot.folder.join(PUBLISHED).join(format!(".{}", version_name(number))));
    let _ = std::fs::remove_dir_all(&part.0);
    let (version, notes) = fill(shot, renderer, publishing, &part.0, number, from)?;
    let to = shot.folder.join(PUBLISHED).join(version_name(number));
    std::fs::rename(&part.0, to).map_err(|e| format!("The version could not be saved: {e}."))?;
    Ok(Made { version, unchanged: false, notes })
}

/// A folder that goes when it is not wanted any more, unless it was renamed.
struct Part(PathBuf);

impl Drop for Part {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn fill(
    shot: &Shot,
    renderer: &Renderer,
    publishing: &Publishing,
    part: &Path,
    number: u32,
    made_from: String,
) -> Result<(Version, Vec<String>), String> {
    let clip = &shot.contents.clip;
    let ffmpeg = machine::ffmpeg().ok_or(
        "This machine has no ffmpeg, which a published clip needs. Install ffmpeg and publish again.",
    )?;
    let plan = Order::default().plan(shot)?;
    let count = plan.count();
    let heard = sound::for_film(shot, None, plan.fps, plan.frames.clone()).file.is_some();
    let Writable { formats, lacks } = writable(|kind, sound| ffmpeg.writes(kind, sound), heard);
    if formats.is_empty() {
        return Err("The ffmpeg on this machine cannot write a video for a published clip. Install a full build of ffmpeg and publish again.".into());
    }
    let mut notes: Vec<String> = lacks.iter().filter_map(|what| without(what)).collect();
    publishing.total.store(count * formats.len() as u64 + 1, Ordering::Relaxed);
    let [picture, films @ ..] = &publishing.jobs;
    let mut video = Vec::new();
    let mut made = Vec::new();
    for (format, job) in formats.into_iter().zip(films) {
        let name = if format == Format::Mp4 { "clip.mp4" } else { "clip.webm" };
        let order = Order { format, ..Order::default() };
        let film = write(shot, &order, &part.join(name), renderer, job)?;
        video.push(file(part, name, format.media_type())?);
        for note in &film.notes {
            if !notes.contains(note) {
                notes.push(note.clone());
            }
        }
        made.push(film);
    }
    let sound = made.iter().all(|film| film.sound);
    let film = made.into_iter().next().expect("there is a format");
    let save = |name: &str, kind: &str, bytes: &[u8]| {
        std::fs::write(part.join(name), bytes)
            .map_err(|e| format!("`{name}` could not be saved: {e}."))?;
        file(part, name, kind)
    };
    let first = clip.scenes.iter().find(|scene| !scene.hidden).expect("the video has a scene");
    let at = Some(shot.landed(first));
    // In its scene, so that the last moment of it is not the first of the next.
    let scene = Some(first.id.clone());
    let order = Order { format: Format::Png, scene, at, ..Order::default() };
    write(shot, &order, &part.join("poster.png"), renderer, picture)?;
    let mut files = Vec::new();
    for (language, text) in captions(shot) {
        let file = save(&format!("{language}.vtt"), "text/vtt", text.as_bytes())?;
        files.push(Captions { label: language_name(&language), language, file });
    }
    let spans = clip.spans(clip.fps);
    let version = Version {
        format: FORMAT.into(),
        version: number,
        title: clip.title.clone(),
        claim: clip.claim.clone(),
        published: now(),
        made_from,
        seconds: film.seconds,
        fps: film.fps,
        width: film.width,
        height: film.height,
        sound,
        lacks,
        video,
        poster: file(part, "poster.png", "image/png")?,
        captions: files,
        transcript: save("transcript.txt", "text/plain", transcript(shot).as_bytes())?,
        scenes: spans
            .iter()
            .filter_map(|span| {
                let scene = clip.scene(&span.scene)?;
                let (id, name) = (scene.id.clone(), scene.name.clone());
                Some(Chapter { id, name, at: span.at as f64 / 1000.0 })
            })
            .collect(),
        extra: Extra::new(),
    };
    let mut text = serde_json::to_string_pretty(&version).map_err(|e| e.to_string())?;
    text.push('\n');
    // The last one, since it says that the version is whole.
    std::fs::write(part.join(VERSION_FILE), text)
        .map_err(|e| format!("`{VERSION_FILE}` could not be saved: {e}."))?;
    Ok((version, notes))
}

/// The videos of a version, the one for most players first: MP4 for slides and most programs, and WebM
/// for browsers that come without the MP4's codec.
const VIDEOS: [(Format, canvas_motion::Format); 2] =
    [(Format::Mp4, canvas_motion::Format::Mp4), (Format::WebM, canvas_motion::Format::WebM)];

/// What a machine can write of a version.
#[derive(Debug, PartialEq)]
struct Writable {
    formats: Vec<Format>,
    /// As in [`Version::lacks`].
    lacks: Vec<String>,
}

/// What can be written by what ffmpeg says about a kind of file with or without sound. A video that
/// would be silent beside one that is heard is left out, since nobody would know why.
fn writable(writes: impl Fn(canvas_motion::Format, bool) -> bool, sound: bool) -> Writable {
    let heard = sound && VIDEOS.iter().any(|(_, kind)| writes(*kind, true));
    let can = VIDEOS.iter().filter(|(_, kind)| writes(*kind, heard));
    let formats: Vec<Format> = can.map(|(format, _)| *format).collect();
    let kinds = VIDEOS.iter().filter(|(format, _)| !formats.contains(format));
    let mut lacks: Vec<String> = kinds.map(|(format, _)| format.media_type().into()).collect();
    if sound && !heard {
        lacks.push(SOUND.into());
    }
    Writable { formats, lacks }
}

/// Whether a version lacks something that can be written now, and nothing it has would be lost.
fn fuller(version: &Version, writes: impl Fn(canvas_motion::Format, bool) -> bool) -> bool {
    let silent = version.lacks.iter().any(|what| what == SOUND);
    let now = writable(writes, version.sound || silent);
    let lost = |what: &str| now.lacks.iter().any(|lacks| lacks == what);
    if silent && !lost(SOUND) && !now.formats.is_empty() {
        return true;
    }
    (silent || !lost(SOUND))
        && !version.video.iter().any(|video| lost(&video.media_type))
        && version.lacks.iter().any(|what| !lost(what))
}

fn fuller_now(version: &Version) -> bool {
    // Most lack nothing, and asking ffmpeg takes a moment.
    !version.lacks.is_empty()
        && machine::ffmpeg().is_some_and(|it| fuller(version, |kind, sound| it.writes(kind, sound)))
}

/// What it means that a version lacks a video. An export says it of the sound.
fn without(what: &str) -> Option<String> {
    let which = match what {
        "video/mp4" => "an MP4, which slides in PowerPoint need",
        "video/webm" => "a WebM, which some browsers need",
        _ => return None,
    };
    Some(format!("The ffmpeg on this machine cannot write {which}."))
}

fn file(folder: &Path, name: &str, kind: &str) -> Result<PublishedFile, String> {
    let about = std::fs::metadata(folder.join(name));
    let bytes = about.map_err(|e| format!("`{name}` could not be read: {e}."))?.len();
    Ok(PublishedFile { file: name.into(), media_type: kind.into(), bytes })
}

/// The captions of the clip as WebVTT, by language.
fn captions(shot: &Shot) -> Vec<(String, String)> {
    let (all, _) = captions::all(&shot.contents);
    let all = all.into_iter().filter(|(_, found)| !found.is_empty());
    let text = |found: &[_]| captions::file(found, &shot.contents.clip, None, None, Show::Vtt);
    all.map(|(language, found)| (language.to_string(), text(&found))).collect()
}

/// What is said in the clip, scene by scene, or what a scene shows where nobody speaks.
fn transcript(shot: &Shot) -> String {
    let clip = &shot.contents.clip;
    let script = shot.contents.files.get(SCRIPT).map_or("", String::as_str);
    let scenes = clip.scenes.iter().filter(|scene| !scene.hidden).filter_map(|scene| {
        let words = narration(script, &scene.id).unwrap_or_else(|| scene.words.trim().to_string());
        (!words.is_empty()).then_some(words)
    });
    let mut out = [clip.title.clone()].into_iter().chain(scenes).collect::<Vec<_>>().join("\n\n");
    out.push('\n');
    out
}

/// A language's own name for the menu of a player, or its tag.
fn language_name(tag: &str) -> String {
    let short = tag.split(['-', '_']).next().unwrap_or_default().to_lowercase();
    let name = match short.as_str() {
        "ar" => "العربية",
        "cs" => "Čeština",
        "da" => "Dansk",
        "de" => "Deutsch",
        "el" => "Ελληνικά",
        "en" => "English",
        "es" => "Español",
        "fi" => "Suomi",
        "fr" => "Français",
        "he" => "עברית",
        "hi" => "हिन्दी",
        "hu" => "Magyar",
        "id" => "Bahasa Indonesia",
        "it" => "Italiano",
        "ja" => "日本語",
        "ko" => "한국어",
        "nb" | "no" => "Norsk",
        "nl" => "Nederlands",
        "pl" => "Polski",
        "pt" => "Português",
        "ro" => "Română",
        "ru" => "Русский",
        "sv" => "Svenska",
        "th" => "ไทย",
        "tr" => "Türkçe",
        "uk" => "Українська",
        "vi" => "Tiếng Việt",
        "zh" => "中文",
        _ => return tag.into(),
    };
    // Two kinds of one language need telling apart.
    if short.len() == tag.len() { name.into() } else { format!("{name} ({tag})") }
}

/// The time as `2026-05-04T10:20:30Z`.
fn now() -> String {
    written(SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs()))
}

fn written(seconds: u64) -> String {
    let (day, rest) = ((seconds / 86_400) as i64, seconds % 86_400);
    // The calendar repeats every 400 years, and a year that begins in March ends with its leap day.
    let shifted = day + 719_468;
    let era = shifted / 146_097;
    let of_era = shifted % 146_097;
    let year_of_era = (of_era - of_era / 1_460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let from_march = (5 * of_year + 2) / 153;
    let date = of_year - (153 * from_march + 2) / 5 + 1;
    let month = if from_march < 10 { from_march + 3 } else { from_march - 9 };
    let year = era * 400 + year_of_era + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{date:02}T{:02}:{:02}:{:02}Z",
        rest / 3600,
        rest / 60 % 60,
        rest % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_the_time() {
        assert_eq!(written(0), "1970-01-01T00:00:00Z");
        assert_eq!(written(951_782_399), "2000-02-28T23:59:59Z");
        assert_eq!(written(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(written(1_798_761_599), "2026-12-31T23:59:59Z");
    }

    #[test]
    fn says_what_a_machine_leaves_out() {
        use canvas_motion::Format::{Mp4, WebM};
        let all = |_, _| true;
        let no_mp4 = |kind, _| kind == WebM;
        let mp4_only_heard = |kind, sound: bool| kind == Mp4 || !sound;
        let deaf = |_, sound: bool| !sound;
        let lacks = |now: Writable| now.lacks;
        assert_eq!(
            writable(all, true),
            Writable { formats: vec![Format::Mp4, Format::WebM], lacks: Vec::new() }
        );
        assert_eq!(lacks(writable(no_mp4, false)), ["video/mp4"]);
        // A silent WebM beside an MP4 with sound is worse than none.
        assert_eq!(writable(mp4_only_heard, true).formats, [Format::Mp4]);
        assert!(lacks(writable(mp4_only_heard, false)).is_empty());
        let silent = writable(deaf, true);
        assert_eq!((silent.formats.len(), silent.lacks), (2, vec![SOUND.to_string()]));

        let example = include_str!("../../../schemas/published.v1.example.json");
        let mut version: Version = serde_json::from_str(example).unwrap();
        assert!(!fuller(&version, all));
        version.sound = true;
        version.video.retain(|video| video.media_type == "video/webm");
        version.lacks = vec!["video/mp4".into()];
        assert!(fuller(&version, all) && !fuller(&version, no_mp4));
        // This one would lose the WebM, or the sound.
        assert!(!fuller(&version, mp4_only_heard) && !fuller(&version, deaf));
        version.sound = false;
        version.lacks = vec![SOUND.into()];
        assert!(fuller(&version, mp4_only_heard) && !fuller(&version, deaf));
        assert!(!fuller(&version, |_, _| false));
    }

    #[test]
    fn names_languages_for_people() {
        assert_eq!(language_name("en"), "English");
        assert_eq!(language_name("pt-BR"), "Português (pt-BR)");
        assert_eq!(language_name("tlh"), "tlh");
    }
}
