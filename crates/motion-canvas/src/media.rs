//! The files that a person brings into a clip: videos and photos. They are kept in `media/` as they
//! came, except for a photo that would show on its side or is far larger than any frame. The preview
//! plays small copies, since a browser reads fewer formats than ffmpeg and is slow to jump in a large
//! file.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Cursor, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use canvas_engine::tools::arg_str;
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use canvas_motion::{Ffmpeg, FilmInfo};
use clip_model::BUILD;
use image::codecs::jpeg::JpegEncoder;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageFormat, ImageReader};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::machine::Machine;
use crate::module::{MotionModule, clip_path};
use crate::presence::Work;
use crate::scene::{LARGEST, picture_type};
use crate::store::inside;
use crate::tools::{blocking, err, kept_by_windows, path_schema};

/// The folder of a clip that they are in.
pub const FOLDER: &str = "media";
/// The largest file that can be brought in, in bytes.
pub const HEAVIEST: u64 = 2 << 30;
/// The longest video, and all videos of a clip together, in seconds.
pub const LONGEST: f64 = 600.0;
pub const LONGEST_ALL: f64 = 3600.0;
/// How many videos a clip can have.
pub const MOST_FILMS: usize = 40;
/// The long side that a photo is brought down to, in pixels: a whole 4K frame.
const PHOTO: u32 = 3840;
/// The short side of the copies that the preview plays.
const COPY: u32 = 540;
/// Where the copies are, in the clip's folder for what can be made again.
const COPIES: &str = ".preview";

const NO_FFMPEG: &str = "Videos are read with ffmpeg, and this machine has none that works. Install ffmpeg and try again.";

/// The kinds of video a clip can hold, by the end of the name.
pub fn film_type(path: &str) -> Option<&'static str> {
    let (_, extension) = path.rsplit_once('.')?;
    Some(match extension.to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        _ => return None,
    })
}

/// A file in the clip's `media/`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Item {
    /// Its path in the clip's folder.
    pub file: String,
    /// `film` or `picture`.
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seconds: Option<f64>,
    /// Whether a video has sound.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub sound: bool,
    pub bytes: u64,
    /// Another one when the file has changed.
    pub version: String,
    /// Why it cannot be shown.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

/// How far the preview's copy of a video is.
pub enum Preview {
    Ready(PathBuf),
    /// The part that is done, from 0 to 1.
    Making(f64),
    Failed(String),
}

#[derive(Default)]
struct Making {
    /// In thousandths.
    done: AtomicU32,
    problem: Mutex<Option<String>>,
}

type Stamp = (u64, Option<SystemTime>);

/// What is known of the files, for all clips.
#[derive(Default)]
pub struct Media {
    /// The program, with what the shared crate does with it. Looked for until there is one.
    ffmpeg: Mutex<Option<(PathBuf, Ffmpeg)>>,
    films: Mutex<HashMap<PathBuf, (Stamp, Option<FilmInfo>)>>,
    /// Whether files without a picture have a sound.
    sounds: Mutex<HashMap<PathBuf, (Stamp, bool)>>,
    /// Held while the sound of a video is read.
    listening: Mutex<()>,
    /// Copies that are being made, or could not be, by where they go.
    making: Mutex<HashMap<PathBuf, Arc<Making>>>,
    /// One copy at a time, since each uses every processor.
    turn: Mutex<()>,
    /// Held while a file gets its name.
    placing: Mutex<()>,
}

pub fn specs() -> Vec<ToolSpec> {
    vec![ToolSpec::new(
        "import_media",
        "Copy videos (MP4, MOV, WebM) and photos (JPEG, PNG, WebP, GIF, SVG) into the clip, from anywhere on this machine. The files themselves stay as they are. The answer has each one's path in the clip, its size, and how long a video is. Then show it: a video with `Film` and `film` on its track, a photo with an import and `<image>`.",
        json!({
            "type": "object",
            "properties": {
                "path": path_schema(),
                "files": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": 40, "description": "Paths in the project, or whole paths." }
            },
            "required": ["path", "files"]
        }),
    )]
}

fn stamp(file: &Path) -> Stamp {
    let about = std::fs::metadata(file).ok();
    (about.as_ref().map_or(0, |it| it.len()), about.and_then(|it| it.modified().ok()))
}

fn version((bytes, at): Stamp) -> String {
    let at = at.and_then(|at| at.duration_since(SystemTime::UNIX_EPOCH).ok());
    format!("{bytes:x}-{:x}", at.map_or(0, |at| at.as_millis()))
}

/// What tells one state of a file from another, for a key.
pub fn version_of(file: &Path) -> String {
    version(stamp(file))
}

impl Media {
    fn program(&self) -> Option<(PathBuf, Ffmpeg)> {
        let mut found = self.ffmpeg.lock().unwrap();
        if found.is_none() {
            let program = Machine::from_env().ffmpeg?.path;
            *found = Some((program.clone(), Ffmpeg::at(program)?));
        }
        found.clone()
    }

    pub fn ffmpeg(&self) -> Option<Ffmpeg> {
        self.program().map(|(_, ffmpeg)| ffmpeg)
    }

    /// What a video is, or nothing when it cannot be read.
    pub fn film(&self, file: &Path) -> Option<FilmInfo> {
        let now = stamp(file);
        if let Some((then, film)) = self.films.lock().unwrap().get(file)
            && *then == now
        {
            return film.clone();
        }
        let film = self.ffmpeg()?.film(file);
        self.films.lock().unwrap().insert(file.into(), (now, film.clone()));
        film
    }

    /// Whether a file has a sound that can be read. Only asked of files without a picture.
    fn only_sounds(&self, file: &Path) -> bool {
        let now = stamp(file);
        if let Some((then, sounds)) = self.sounds.lock().unwrap().get(file)
            && *then == now
        {
            return *sounds;
        }
        let Some((program, _)) = self.program() else { return false };
        let mut command = quiet(&program);
        command.arg("-i").arg(named(file)).args(["-map", "0:a:0", "-frames:a", "1"]);
        let ended = command.args(["-f", "null", "-"]).output();
        let sounds = ended.is_ok_and(|ended| ended.status.success());
        self.sounds.lock().unwrap().insert(file.into(), (now, sounds));
        sounds
    }

    /// The sound of a video as a file that is quick to read, beside the preview's copy. ffmpeg knows more
    /// kinds than the mixer, such as the surround sound of a phone. Nothing when the video has none, or
    /// there is no ffmpeg.
    pub fn sound(&self, folder: &Path, src: &str, file: &Path) -> Option<Result<PathBuf, String>> {
        self.film(file).filter(|film| film.sound)?;
        let (program, _) = self.program()?;
        let to = copy_path(folder, src, file).with_extension("flac");
        // One at a time, so that the mix for a page and an export do not make the same one.
        let _one = self.listening.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if to.is_file() {
            return Some(Ok(to));
        }
        let make = || {
            let into = to.parent().ok_or("it has no folder")?;
            std::fs::create_dir_all(into).map_err(|e| e.to_string())?;
            clear_old(into, &to);
            let half = to.with_extension("flac.part");
            let mut command = quiet(&program);
            command.arg("-i").arg(named(file)).args(["-map", "0:a:0"]);
            // A sound that starts after the picture still does. It keeps its channels, since ffmpeg
            // makes one or six into two that are quieter. What FLAC has no place for goes to the nearest.
            let known = "mono|stereo|3.0|quad|quad(side)|5.0|5.0(side)|5.1|5.1(side)|6.1|7.1";
            let as_it_is =
                format!("aresample=48000:async=1:first_pts=0,aformat=channel_layouts={known}");
            command.args(["-af", &as_it_is]);
            command.args(["-sample_fmt", "s16", "-c:a", "flac", "-compression_level", "0"]);
            let out = command.args(["-f", "flac"]).arg(named(&half)).output();
            let out = out.map_err(|e| e.to_string())?;
            if !out.status.success() {
                let _ = std::fs::remove_file(&half);
                let said = String::from_utf8_lossy(&out.stderr);
                let why = said.lines().last().unwrap_or("ffmpeg stopped");
                return Err(why.trim_end_matches('.').to_string());
            }
            std::fs::rename(&half, &to).map_err(|e| e.to_string())
        };
        Some(make().map(|()| to.clone()))
    }

    fn item(&self, folder: &Path, path: &str) -> Option<Item> {
        let file = folder.join(path);
        let about = stamp(&file);
        let mut item = Item {
            file: path.into(),
            kind: if film_type(path).is_some() { "film" } else { "picture" },
            width: None,
            height: None,
            seconds: None,
            sound: false,
            bytes: about.0,
            version: version(about),
            problem: None,
        };
        if item.kind == "film" {
            match self.film(&file) {
                Some(film) => {
                    (item.width, item.height) = (Some(film.width), Some(film.height));
                    // Down, so that a trim to the end never asks for more than there is.
                    item.seconds = film.seconds.map(|s| (s * 1000.0).floor() / 1000.0);
                    item.sound = film.sound;
                }
                None if self.ffmpeg().is_none() => item.problem = Some(NO_FFMPEG.into()),
                // A recording of the narration can have the name of a video.
                None if self.only_sounds(&file) => return None,
                None => item.problem = Some(format!("`{path}` is not a video that can be read.")),
            }
        } else {
            picture_type(path)?;
            if let Some((width, height)) = picture_size(&file) {
                (item.width, item.height) = (Some(width), Some(height));
            }
        }
        Some(item)
    }

    /// Every video and picture of a clip, by name.
    pub fn all(&self, root: &Path, folder: &Path) -> Vec<Item> {
        let mut out = Vec::new();
        let mut left = vec![(FOLDER.to_string(), 0)];
        while let Some((at, depth)) = left.pop() {
            if !inside(root, &folder.join(&at)) {
                continue;
            }
            for entry in std::fs::read_dir(folder.join(&at)).into_iter().flatten().flatten() {
                let Ok(name) = entry.file_name().into_string() else { continue };
                let path = format!("{at}/{name}");
                if name.starts_with('.') || !inside(root, &entry.path()) {
                    continue;
                }
                match std::fs::metadata(entry.path()) {
                    Ok(about) if about.is_dir() && depth < 3 => left.push((path, depth + 1)),
                    Ok(about) if about.is_file() => out.extend(self.item(folder, &path)),
                    _ => {}
                }
            }
        }
        out.sort_by(|a, b| a.file.cmp(&b.file));
        out
    }

    /// An empty file in the clip for what is on its way in. It goes when this is dropped.
    pub fn arriving(&self, root: &Path, folder: &Path) -> Result<Arriving, String> {
        static COUNT: AtomicU32 = AtomicU32::new(0);
        let into = folder.join(FOLDER);
        if !inside(root, &into) {
            return Err(format!("The clip's `{FOLDER}` folder leads outside the project."));
        }
        let failed = |e| format!("The file could not be put into the clip: {e}.");
        std::fs::create_dir_all(&into).map_err(failed)?;
        let count = COUNT.fetch_add(1, Ordering::Relaxed);
        let file = into.join(format!(".arriving-{}-{count}", std::process::id()));
        std::fs::File::create(&file).map_err(failed)?;
        Ok(Arriving { file })
    }

    /// Give a file that has arrived its place in the clip, or say why it cannot have one.
    pub fn take(
        &self,
        root: &Path,
        folder: &Path,
        name: &str,
        from: &Arriving,
    ) -> Result<Item, String> {
        let shown = name.rsplit(['/', '\\']).next().unwrap_or(name);
        let failed = |e: std::io::Error| format!("“{shown}” could not be put into the clip: {e}.");
        let extension = shown.rsplit_once('.').map(|(_, end)| end.to_ascii_lowercase());
        let extension = extension.unwrap_or_default();
        let mut start = Vec::new();
        let file = std::fs::File::open(&from.file).map_err(failed)?;
        file.take(4096).read_to_end(&mut start).map_err(failed)?;
        if start.is_empty() {
            return Err(format!("“{shown}” is empty."));
        }
        let ending = if let Some(ending) = photo(shown, &extension, &start, &from.file)? {
            ending
        } else {
            self.fits(root, folder, shown, &from.file)?;
            match film_type(shown) {
                Some(_) => extension,
                None => {
                    return Err(format!(
                        "“{shown}” is a video of a kind that a clip cannot hold. Use MP4, MOV or WebM."
                    ));
                }
            }
        };
        let _placing = self.placing.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let path = match same_file(folder, &ending, &from.file) {
            Some(path) => path,
            None => {
                let stem = shown.rsplit_once('.').map_or(shown, |(stem, _)| stem);
                let path = free_name(folder, stem, &ending);
                std::fs::rename(&from.file, folder.join(&path)).map_err(failed)?;
                path
            }
        };
        self.item(folder, &path).ok_or_else(|| format!("“{shown}” could not be read."))
    }

    /// Whether a video can be read and the clip has room for it.
    fn fits(&self, root: &Path, folder: &Path, shown: &str, file: &Path) -> Result<(), String> {
        let ffmpeg = self.ffmpeg().ok_or(NO_FFMPEG)?;
        let film = ffmpeg.film(file).ok_or_else(|| {
            format!(
                "“{shown}” is not a video or a photo that can be read. Use MP4, MOV or WebM for a video, and JPEG, PNG, WebP, GIF or SVG for a picture."
            )
        })?;
        let seconds = film.seconds.unwrap_or_default();
        if seconds > LONGEST {
            return Err(format!(
                "“{shown}” is {} long. A video can be up to {} minutes, so cut it shorter first.",
                minutes(seconds),
                LONGEST / 60.0
            ));
        }
        let have: Vec<Item> =
            self.all(root, folder).into_iter().filter(|item| item.kind == "film").collect();
        if have.len() >= MOST_FILMS {
            return Err(format!(
                "The clip has {MOST_FILMS} videos already, the most it can hold. Take one out of its `{FOLDER}` folder first."
            ));
        }
        let all: f64 = have.iter().filter_map(|item| item.seconds).sum();
        if all + seconds > LONGEST_ALL {
            return Err(format!(
                "With “{shown}”, the clip's videos would be longer than {} minutes in all, the most it can hold.",
                LONGEST_ALL / 60.0
            ));
        }
        Ok(())
    }

    /// The small copy of a video that the preview plays. The first call starts to make it.
    pub fn preview(self: &Arc<Self>, folder: &Path, src: &str, file: &Path) -> Preview {
        let to = copy_path(folder, src, file);
        if to.is_file() {
            return Preview::Ready(to);
        }
        let mut making = self.making.lock().unwrap();
        if let Some(it) = making.get(&to) {
            if let Some(problem) = it.problem.lock().unwrap().clone() {
                return Preview::Failed(problem);
            }
            return Preview::Making(f64::from(it.done.load(Ordering::Relaxed)) / 1000.0);
        }
        // It was finished just before the list was locked.
        if to.is_file() {
            return Preview::Ready(to);
        }
        let it = Arc::new(Making::default());
        making.insert(to.clone(), it.clone());
        drop(making);
        let (media, file, src) = (self.clone(), file.to_path_buf(), src.to_string());
        std::thread::spawn(move || {
            let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _turn = media.turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                media.copy(&file, &to, &it.done)
            }));
            match made.unwrap_or_else(|_| Err("it stopped unexpectedly".into())) {
                Ok(()) => drop(media.making.lock().unwrap().remove(&to)),
                Err(why) => {
                    let said = format!("The video `{src}` cannot be shown in the preview: {why}.");
                    *it.problem.lock().unwrap() = Some(said);
                }
            }
        });
        Preview::Making(0.0)
    }

    /// Try again what could not be done, such as after ffmpeg was installed.
    pub fn forget_problems(&self) {
        self.making.lock().unwrap().retain(|_, it| it.problem.lock().unwrap().is_none());
        self.films.lock().unwrap().retain(|_, (_, film)| film.is_some());
    }

    fn copy(&self, file: &Path, to: &Path, done: &AtomicU32) -> Result<(), String> {
        let (program, ffmpeg) =
            self.program().ok_or("this machine has no ffmpeg that works; install ffmpeg")?;
        let film = self.film(file).ok_or("ffmpeg cannot read it")?;
        let failed = |e: std::io::Error| e.to_string();
        let into = to.parent().ok_or("it has no folder")?;
        std::fs::create_dir_all(into).map_err(failed)?;
        clear_old(into, to);
        let short = film.width.min(film.height).max(1);
        let part = (f64::from(COPY) / f64::from(short)).min(1.0);
        let even = |side: u32| ((f64::from(side) * part / 2.0).round() as u32 * 2).max(2);
        let look = format!(
            "{}scale={}:{}:out_color_matrix=bt601:out_range=tv,setsar=1,format={}",
            ffmpeg.colours(&film),
            even(film.width),
            even(film.height),
            if film.alpha { "yuva420p" } else { "yuv420p" },
        );
        let half = to.with_extension("part");
        let mut command = quiet(&program);
        match (film.alpha, film.codec.as_str()) {
            // Only these decoders read the see-through parts of a WebM.
            (true, "vp8") => drop(command.args(["-c:v", "libvpx"])),
            (true, "vp9") => drop(command.args(["-c:v", "libvpx-vp9"])),
            _ => {}
        }
        command.arg("-i").arg(named(file));
        command.args(["-map", "0:V:0", "-an", "-sn", "-dn", "-vf", &look]);
        command.args(["-fps_mode", "passthrough", "-colorspace", "smpte170m"]);
        // Every browser plays VP8. A key frame every few frames makes jumps quick.
        command.args(["-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8"]);
        command.args(["-crf", "18", "-b:v", "3M", "-g", "12", "-auto-alt-ref", "0"]);
        let threads = std::thread::available_parallelism().map_or(2, |n| n.get().min(8));
        command.args(["-threads", &threads.to_string()]);
        command.args(["-progress", "pipe:1", "-f", "webm"]).arg(named(&half));
        let command = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = command.spawn().map_err(failed)?;
        let said = child.stderr.take().map(|said| {
            std::thread::spawn(move || {
                let mut text = Vec::new();
                let _ = BufReader::new(said).read_to_end(&mut text);
                String::from_utf8_lossy(&text).lines().last().unwrap_or_default().to_string()
            })
        });
        let seconds = film.seconds.unwrap_or(LONGEST).max(0.001);
        for line in BufReader::new(child.stdout.take().expect("it is piped")).lines() {
            let Ok(line) = line else { break };
            let at = line.strip_prefix("out_time_us=").and_then(|at| at.parse::<f64>().ok());
            if let Some(at) = at {
                let part = (at / 1e6 / seconds).clamp(0.0, 1.0);
                done.store((part * 1000.0) as u32, Ordering::Relaxed);
            }
        }
        let ended = child.wait().map_err(failed)?;
        let said = said.and_then(|said| said.join().ok()).unwrap_or_default();
        if !ended.success() {
            let _ = std::fs::remove_file(&half);
            let why = if said.is_empty() { "ffmpeg stopped".into() } else { said };
            return Err(why.trim_end_matches('.').to_string());
        }
        std::fs::rename(&half, to).map_err(failed)
    }
}

/// ffmpeg, which says nothing but what goes wrong.
fn quiet(program: &Path) -> Command {
    let mut command = Command::new(program);
    command.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-y"]).stdin(Stdio::null());
    command
}

/// The name of a file for ffmpeg. Without this, one with a colon in it is taken for a protocol.
fn named(path: &Path) -> OsString {
    let mut name = OsString::from("file:");
    name.push(path);
    name
}

/// Take away the copies, of the kind that `to` is, of the file as it was before.
fn clear_old(folder: &Path, to: &Path) {
    let name = to.file_name().and_then(|name| name.to_str()).unwrap_or_default();
    let (start, _) = name.rsplit_once('-').unwrap_or((name, ""));
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let old = entry.path();
        let same = old.file_name().and_then(|name| name.to_str()?.rsplit_once('-'));
        if same.is_some_and(|(old, _)| old == start)
            && old != to
            && old.extension() == to.extension()
        {
            let _ = std::fs::remove_file(old);
        }
    }
}

/// How wide and high a picture is.
fn picture_size(file: &Path) -> Option<(u32, u32)> {
    match picture_type(file.to_str()?)? {
        "image/svg+xml" => svg_size(&std::fs::read_to_string(file).ok()?),
        "image/gif" => {
            let mut start = [0; 10];
            std::fs::File::open(file).ok()?.read_exact(&mut start).ok()?;
            let side = |at: usize| u32::from(u16::from_le_bytes([start[at], start[at + 1]]));
            (start.starts_with(b"GIF8") && side(6) * side(8) > 0).then(|| (side(6), side(8)))
        }
        _ => image::image_dimensions(file).ok(),
    }
}

/// The size that an SVG says it has, or else that of its view.
fn svg_size(text: &str) -> Option<(u32, u32)> {
    let (_, root) = text.split_once("<svg")?;
    let (root, _) = root.split_once('>')?;
    let value = |name: &str| {
        root.match_indices(name).find_map(|(at, _)| {
            let after = root[at + name.len()..].trim_start().strip_prefix('=')?.trim_start();
            let quote = after.chars().next().filter(|c| matches!(c, '"' | '\''))?;
            // Not the end of a longer name, such as `stroke-width`.
            root[..at].ends_with(char::is_whitespace).then(|| after[1..].split(quote).next())?
        })
    };
    let pixels = |name: &str| value(name)?.trim().trim_end_matches("px").parse::<f64>().ok();
    let view = value("viewBox").and_then(|view| {
        let sides = view.split([' ', ',']).filter_map(|side| side.parse::<f64>().ok());
        let sides: Vec<f64> = sides.collect();
        (sides.len() == 4).then(|| (sides[2], sides[3]))
    });
    let (width, height) = pixels("width").zip(pixels("height")).or(view)?;
    // A view can be one wide, and only the shape of it counts.
    let up = (64.0 / width.min(height)).max(1.0);
    let side = |side: f64| (side * up).round() as u32;
    (width > 0.0 && height > 0.0 && width.max(height) < 1e6).then(|| (side(width), side(height)))
}

/// Where the copy of a video goes. Another state of the file has another copy.
fn copy_path(folder: &Path, src: &str, file: &Path) -> PathBuf {
    let hash = |text: &str| {
        let hash = Sha256::digest(text.as_bytes());
        hash[..6].iter().map(|b| format!("{b:02x}")).collect::<String>()
    };
    let name = format!("{}-{}.webm", hash(src), version_of(file).replace('-', "_"));
    folder.join(BUILD).join(COPIES).join(name)
}

/// The place for something else that was worked out from a file, beside its copies. It is another one when
/// the file has changed. `about` tells it from others and has no `-`.
pub(crate) fn beside_copies(folder: &Path, src: &str, about: &str, ending: &str) -> PathBuf {
    let copy = copy_path(folder, src, &folder.join(src));
    let name = copy.file_stem().and_then(|name| name.to_str()).unwrap_or_default();
    let (file, version) = name.split_once('-').unwrap_or((name, ""));
    copy.with_file_name(format!("{file}_{}-{version}.{ending}", about.replace('-', "_")))
}

/// A file on its way into a clip.
pub struct Arriving {
    pub file: PathBuf,
}

impl Drop for Arriving {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.file);
    }
}

fn minutes(seconds: f64) -> String {
    let seconds = seconds.round() as u64;
    format!("{}:{:02} minutes", seconds / 60, seconds % 60)
}

/// Make a photo one that every part of the canvas shows alike, in its place. Answers with the ending of
/// its name, or nothing when the file is no photo.
fn photo(
    shown: &str,
    extension: &str,
    start: &[u8],
    file: &Path,
) -> Result<Option<String>, String> {
    let failed = |e: std::io::Error| format!("“{shown}” could not be read: {e}.");
    let too_large =
        || format!("“{shown}” is larger than {} MB, the most a picture can be.", LARGEST >> 20);
    let bytes = std::fs::metadata(file).map_err(failed)?.len();
    let text = String::from_utf8_lossy(start);
    if extension == "svg" || text.trim_start().starts_with("<svg") {
        if !std::fs::read_to_string(file).is_ok_and(|text| text.contains("<svg")) {
            return Err(format!("“{shown}” is not an SVG picture that can be read."));
        }
        return if bytes > LARGEST { Err(too_large()) } else { Ok(Some("svg".into())) };
    }
    // The kinds of picture in the box that MP4 has too.
    let brand = start.get(4..12).filter(|it| it.starts_with(b"ftyp")).map(|it| &it[4..]);
    if brand
        .is_some_and(|it| [b"heic", b"heix", b"hevc", b"mif1", b"msf1"].iter().any(|b| it == *b))
    {
        return Err(format!(
            "“{shown}” is a HEIC photo, which browsers do not show. Save it as a JPEG and add that."
        ));
    }
    if brand == Some(b"avif") {
        return Err(format!(
            "“{shown}” is an AVIF picture. Save it as a JPEG or PNG and add that."
        ));
    }
    let Ok(format) = image::guess_format(start) else { return Ok(None) };
    let ending = match format {
        ImageFormat::Jpeg => "jpg",
        ImageFormat::Png => "png",
        ImageFormat::WebP => "webp",
        ImageFormat::Gif => "gif",
        _ => {
            return Err(format!(
                "“{shown}” is a kind of picture that a clip cannot show. Use JPEG, PNG, WebP, GIF or SVG."
            ));
        }
    };
    let broken = |e: image::ImageError| format!("“{shown}” cannot be read as a picture: {e}.");
    if format == ImageFormat::Gif {
        return if bytes > LARGEST { Err(too_large()) } else { Ok(Some(ending.into())) };
    }
    let data = std::fs::read(file).map_err(failed)?;
    let reader = ImageReader::with_format(Cursor::new(&data), format);
    let mut decoder = reader.into_decoder().map_err(broken)?;
    let turn = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let (width, height) = decoder.dimensions();
    let large = width.max(height) > PHOTO;
    if turn == Orientation::NoTransforms && !large && bytes <= LARGEST {
        return Ok(Some(ending.into()));
    }
    let profile = decoder.icc_profile().ok().flatten();
    let mut picture = DynamicImage::from_decoder(decoder).map_err(broken)?;
    if large {
        picture = picture.resize(PHOTO, PHOTO, image::imageops::FilterType::Lanczos3);
    }
    // A phone keeps a photo as the lens saw it, and says beside it how it was held.
    picture.apply_orientation(turn);
    let mut out = Vec::new();
    let clear = picture.color().has_alpha();
    if clear {
        picture.write_to(&mut Cursor::new(&mut out), ImageFormat::Png).map_err(broken)?;
    } else {
        let picture = picture.to_rgb8();
        let mut encoder = JpegEncoder::new_with_quality(&mut out, 92);
        if let Some(profile) = profile {
            let _ = encoder.set_icc_profile(profile);
        }
        encoder.encode_image(&picture).map_err(broken)?;
    }
    if out.len() as u64 > LARGEST {
        return Err(too_large());
    }
    std::fs::write(file, out).map_err(failed)?;
    Ok(Some(if clear { "png" } else { "jpg" }.into()))
}

/// The file of the clip that holds the same, so that bringing one in twice does not keep it twice.
fn same_file(folder: &Path, ending: &str, new: &Path) -> Option<String> {
    let bytes = std::fs::metadata(new).ok()?.len();
    for entry in std::fs::read_dir(folder.join(FOLDER)).ok()?.flatten() {
        let Ok(name) = entry.file_name().into_string() else { continue };
        let ends = name.rsplit_once('.').is_some_and(|(_, end)| end.eq_ignore_ascii_case(ending));
        let plain = !name.starts_with('.') && ends;
        let as_long = entry.metadata().is_ok_and(|it| it.is_file() && it.len() == bytes);
        if plain && as_long && equal(&entry.path(), new).unwrap_or(false) {
            return Some(format!("{FOLDER}/{name}"));
        }
    }
    None
}

fn equal(a: &Path, b: &Path) -> std::io::Result<bool> {
    let open = |path| std::fs::File::open(path).map(|file| BufReader::with_capacity(1 << 20, file));
    let (mut a, mut b) = (open(a)?, open(b)?);
    loop {
        let (one, other) = (a.fill_buf()?, b.fill_buf()?);
        let shared = one.len().min(other.len());
        if one[..shared] != other[..shared] || (shared == 0 && one.len() != other.len()) {
            return Ok(false);
        }
        if shared == 0 {
            return Ok(true);
        }
        a.consume(shared);
        b.consume(shared);
    }
}

/// The letters and digits of a name, in any script, with a hyphen for whatever is between them. Nothing when
/// that leaves no name that works on every system.
pub(crate) fn plain_name(stem: &str) -> Option<String> {
    let mut plain = String::new();
    for c in stem.chars() {
        // A file name can have 255 bytes, and a number and an ending come after this.
        if plain.chars().count() >= 60 || plain.len() >= 180 {
            break;
        }
        // Accents and vowel signs that are written as letters of their own belong to the one before.
        let sign =
            matches!(c, '\u{300}'..='\u{36f}' | '\u{900}'..='\u{e7f}' | '\u{3099}' | '\u{309a}');
        if c.is_alphanumeric() || c == '_' || (sign && !plain.is_empty()) {
            plain.push(c);
        } else if !plain.is_empty() && !plain.ends_with('-') {
            plain.push('-');
        }
    }
    let plain = plain.trim_end_matches('-');
    let odd = plain.is_empty() || kept_by_windows(&plain.to_ascii_lowercase());
    (!odd).then(|| plain.to_string())
}

/// A name that no file of the clip has, made from the one it came with, that works on every system.
fn free_name(folder: &Path, stem: &str, ending: &str) -> String {
    let plain = plain_name(stem).unwrap_or_else(|| "file".into());
    let numbered = (2..).map(|n| format!("{FOLDER}/{plain}-{n}.{ending}"));
    std::iter::once(format!("{FOLDER}/{plain}.{ending}"))
        .chain(numbered)
        .find(|path| {
            let there = std::fs::symlink_metadata(folder.join(path));
            there.is_err_and(|e| e.kind() == ErrorKind::NotFound)
        })
        .expect("numbers never end")
}

impl MotionModule {
    pub(crate) async fn import_media(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let live = self.open(engine, &path).await?;
        self.presence.show(&live, &Work::on_clip("Adding files to the clip"));
        let files = args["files"].as_array().into_iter().flatten().filter_map(Value::as_str);
        let files: Vec<String> = files.map(String::from).collect();
        let (media, root) = (self.media.clone(), self.root.clone());
        let taken = blocking(move || {
            let folder = root.join(&path);
            files
                .iter()
                .map(|file| {
                    let from = root.join(file);
                    let about = std::fs::metadata(&from);
                    if !about.as_ref().is_ok_and(|it| it.is_file()) {
                        return Err(format!("There is no file `{file}`."));
                    }
                    if about.is_ok_and(|it| it.len() > HEAVIEST) {
                        return Err(too_heavy(file));
                    }
                    let to = media.arriving(&root, &folder)?;
                    // Only what is in it: a file that nobody may change would stay so here.
                    let copied = std::fs::File::open(&from).and_then(|mut from| {
                        std::io::copy(&mut from, &mut std::fs::File::create(&to.file)?)
                    });
                    copied.map_err(|e| format!("`{file}` could not be copied: {e}."))?;
                    media.take(&root, &folder, file, &to)
                })
                .collect::<Vec<Result<Item, String>>>()
        })
        .await?;
        let problems: Vec<&String> = taken.iter().filter_map(|it| it.as_ref().err()).collect();
        let items: Vec<&Item> = taken.iter().filter_map(|it| it.as_ref().ok()).collect();
        if items.is_empty() {
            let all: Vec<&str> = problems.iter().map(|it| it.as_str()).collect();
            return err(all.join(" "));
        }
        let mut out = json!({ "media": items });
        if !problems.is_empty() {
            out["problems"] = json!(problems);
        }
        Ok(ToolOutput::json(out))
    }
}

pub fn too_heavy(name: &str) -> String {
    format!("“{name}” is larger than {} GB, the most a clip can take in.", HEAVIEST >> 30)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_files_for_any_system() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(FOLDER)).unwrap();
        let name = |stem: &str| free_name(dir.path(), stem, "mp4");
        assert_eq!(name("Interview Ada (final)"), "media/Interview-Ada-final.mp4");
        assert_eq!(name("../../etc"), "media/etc.mp4");
        assert_eq!(name("CON"), "media/file.mp4");
        assert_eq!(name("视频 (1)"), "media/视频-1.mp4");
        assert_eq!(name("Überraschung im Cafe\u{301}"), "media/Überraschung-im-Cafe\u{301}.mp4");
        assert_eq!(name("🎉?"), "media/file.mp4");
        std::fs::write(dir.path().join("media/etc.mp4"), "").unwrap();
        assert_eq!(name("etc"), "media/etc-2.mp4");
    }

    #[test]
    fn reads_the_size_of_a_drawing() {
        let size = |root: &str| svg_size(&format!("<?xml version=\"1.0\"?><svg {root}><g/></svg>"));
        assert_eq!(size("width='300' height='100px'"), Some((300, 100)));
        assert_eq!(size("stroke-width=\"9\" viewBox=\"0 0 128,64\""), Some((128, 64)));
        assert_eq!(size("width=\"100%\" height=\"100%\" viewBox=\"0 0 16 8\""), Some((128, 64)));
        assert_eq!(size("width=\"100%\""), None);
        assert_eq!(size("viewBox=\"0 0 0 0\""), None);
    }

    #[test]
    fn finds_what_is_there_already() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(FOLDER)).unwrap();
        std::fs::write(dir.path().join("media/a.png"), "one").unwrap();
        std::fs::write(dir.path().join("media/b.PNG"), "two").unwrap();
        let new = dir.path().join("new");
        std::fs::write(&new, "two").unwrap();
        assert_eq!(same_file(dir.path(), "png", &new).as_deref(), Some("media/b.PNG"));
        std::fs::write(&new, "six").unwrap();
        assert_eq!(same_file(dir.path(), "png", &new), None);
    }
}
