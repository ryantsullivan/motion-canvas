//! What this machine has for exports. ffmpeg and Chromium are not part of the plugin, so a session
//! starts by finding out which are here, rather than with an export that fails later.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use canvas_motion::Browser;

/// How long ffmpeg may take to say what it can do.
const PATIENCE: Duration = Duration::from_secs(3);

/// How to get ffmpeg where there is one way for every machine.
const GET_FFMPEG: &str = if cfg!(windows) {
    "To get it, the person can run `winget install Gyan.FFmpeg` and then close Claude Code and start it again from a new window. "
} else {
    ""
};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Machine {
    pub ffmpeg: Option<Ffmpeg>,
    /// For scenes that need a browser to draw them.
    pub chromium: Option<PathBuf>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ffmpeg {
    pub path: PathBuf,
    pub version: String,
    pub encoders: BTreeSet<String>,
}

/// The ffmpeg that writes video files: the one that `MOTION_CANVAS_FFMPEG` names, or the first on the
/// `PATH`. One that is named and does not work is not replaced by another in silence.
pub fn ffmpeg() -> Option<canvas_motion::Ffmpeg> {
    match named("MOTION_CANVAS_FFMPEG", |name| std::env::var_os(name)) {
        Some(file) => canvas_motion::Ffmpeg::at(file),
        None => canvas_motion::Ffmpeg::find(),
    }
}

/// A sound in a kind of file that every browser plays and that is small, with its media type. `None` when the
/// machine cannot make one.
pub(crate) fn small_sound(wav: &Path) -> Option<(&'static str, Vec<u8>)> {
    let ffmpeg = Ffmpeg::find(|name| std::env::var_os(name))?;
    let (encoder, ending, kind) =
        [("libmp3lame", ".mp3", "audio/mpeg"), ("aac", ".m4a", "audio/mp4")]
            .into_iter()
            .find(|(encoder, ..)| ffmpeg.encoders.contains(*encoder))?;
    let to = tempfile::Builder::new().prefix("motion-canvas-").suffix(ending).tempfile().ok()?;
    // Closed, since Windows may not let another program write a file that is open here.
    let to = to.into_temp_path();
    let done = Command::new(&ffmpeg.path)
        .args(["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i"])
        .arg(wav)
        .args(["-c:a", encoder, "-b:a", "160k"])
        .arg(&to)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    let bytes = done.ok()?.success().then(|| std::fs::read(&to).ok())??;
    Some((kind, bytes))
}

/// The browser for scenes that need one: the one that `MOTION_CANVAS_CHROMIUM` names, or the one that
/// every canvas finds.
pub fn browser() -> Option<Browser> {
    match named("MOTION_CANVAS_CHROMIUM", |name| std::env::var_os(name)) {
        Some(file) => runs(&file).then(|| Browser::new(file)),
        None => Browser::find(),
    }
}

/// The program that the environment `var` names under `name`.
fn named(name: &str, var: impl Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    var(name).filter(|value| !value.is_empty()).map(PathBuf::from)
}

impl Machine {
    pub fn from_env() -> Self {
        let chromium = browser().map(|browser| browser.program);
        Self { ffmpeg: Ffmpeg::find(|name| std::env::var_os(name)), chromium }
    }

    /// What can be exported here and what cannot, in a sentence or two.
    pub fn describe(&self) -> String {
        let browser = match &self.chromium {
            Some(_) => "Chromium is here for scenes that need a browser.",
            None => {
                "There is no Chromium, so a scene that needs a browser (HTML layout, CSS effects or WebGL) cannot be exported."
            }
        };
        let Some(ffmpeg) = &self.ffmpeg else {
            return format!(
                "There is no working ffmpeg on this machine, so it cannot write video files. {GET_FFMPEG}{browser}"
            );
        };
        let (can, cannot): (Vec<_>, Vec<_>) =
            Format::ALL.into_iter().partition(|format| ffmpeg.writes(*format));
        let names = |formats: Vec<Format>| {
            formats.into_iter().map(Format::name).collect::<Vec<_>>().join(", ")
        };
        let mut said = match can.is_empty() {
            true => format!("ffmpeg {} on this machine", ffmpeg.version),
            false => format!("ffmpeg {} on this machine can write {}", ffmpeg.version, names(can)),
        };
        if !cannot.is_empty() {
            said += if said.contains("can write") { ", and has" } else { " has" };
            said += &format!(" no encoder for {}", names(cannot));
        }
        format!("{said}. {browser}")
    }
}

/// The formats that come from ffmpeg.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Mp4,
    WebM,
    Gif,
    /// ProRes 4444, which keeps a clear background.
    Mov,
}

impl Format {
    pub const ALL: [Self; 4] = [Self::Mp4, Self::WebM, Self::Gif, Self::Mov];

    pub fn name(self) -> &'static str {
        match self {
            Self::Mp4 => "MP4",
            Self::WebM => "WebM",
            Self::Gif => "GIF",
            Self::Mov => "MOV with a clear background",
        }
    }

    /// The encoders it takes: one from each list.
    fn needs(self) -> &'static [&'static [&'static str]] {
        match self {
            Self::Mp4 => &[&["libx264"], &["aac", "libfdk_aac"]],
            Self::WebM => &[&["libvpx-vp9"], &["libopus", "opus"]],
            Self::Gif => &[&["gif"]],
            Self::Mov => &[&["prores_ks"]],
        }
    }
}

impl Ffmpeg {
    /// Look where `var`, the environment, says, as [`ffmpeg`] does, but for one that writes any format.
    pub fn find(var: impl Fn(&str) -> Option<OsString>) -> Option<Self> {
        if let Some(file) = named("MOTION_CANVAS_FFMPEG", &var) {
            return Self::ask(&file);
        }
        let path = var("PATH")?;
        let name = format!("ffmpeg{}", std::env::consts::EXE_SUFFIX);
        let mut found = std::env::split_paths(&path)
            .map(|dir| dir.join(&name))
            .filter(|file| runs(file))
            .filter_map(|file| Self::ask(&file));
        let first = found.next()?;
        // An export takes the first that writes MP4, so that one is told about where there are more.
        if first.writes(Format::Mp4) {
            return Some(first);
        }
        found.find(|other| other.writes(Format::Mp4)).or(Some(first))
    }

    /// Ask the program at `path` what it is. `None` when it does not answer like ffmpeg.
    fn ask(path: &Path) -> Option<Self> {
        let version = output(path, &["-hide_banner", "-version"])?;
        let version = version.strip_prefix("ffmpeg version ")?.split_whitespace().next()?;
        let encoders = output(path, &["-hide_banner", "-encoders"])?;
        // After the legend, each line has flags and then a name: ` V....D libx264   H.264 …`.
        let list = encoders.split_once("------")?.1;
        let encoders = list
            .lines()
            .filter_map(|line| line.split_whitespace().nth(1).map(String::from))
            .collect();
        Some(Self { path: path.into(), version: version.into(), encoders })
    }

    pub fn writes(&self, format: Format) -> bool {
        format.needs().iter().all(|any| any.iter().any(|name| self.encoders.contains(*name)))
    }
}

/// What a program prints, unless it fails or takes too long.
fn output(program: &Path, args: &[&str]) -> Option<String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut text = Vec::new();
        let read = stdout.read_to_end(&mut text);
        let _ = tx.send(read.map(|_| text));
    });
    let text = rx.recv_timeout(PATIENCE);
    if text.is_err() {
        let _ = child.kill();
    }
    let done = child.wait().ok()?;
    let text = text.ok()?.ok()?;
    done.success().then(|| String::from_utf8_lossy(&text).into_owned())
}

/// Whether `file` is a program.
#[cfg(unix)]
fn runs(file: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(file).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// Whether `file` is a program. On Windows the name says so.
#[cfg(windows)]
fn runs(file: &Path) -> bool {
    file.extension().is_some_and(|end| end.eq_ignore_ascii_case("exe")) && file.is_file()
}
