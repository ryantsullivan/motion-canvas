//! The models, and how one comes here: from where its makers publish it, or from files that the person
//! has. Each file is held to its size and its SHA-256, so nothing else is ever read as a model.

use std::ffi::OsString;
use std::fs::{File, TryLockError};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

use crate::Failed;

pub struct ModelFile {
    /// Its name in the model's folder.
    pub name: &'static str,
    pub url: &'static str,
    pub bytes: u64,
    pub sha256: &'static str,
}

pub struct Model {
    pub id: &'static str,
    pub name: &'static str,
    /// What it is good for, in a sentence.
    pub about: &'static str,
    pub licence: &'static str,
    pub maker: &'static str,
    pub files: &'static [ModelFile],
}

macro_rules! file {
    ($repo:literal, $path:literal, $name:literal, $bytes:literal, $sha:literal) => {
        ModelFile {
            name: $name,
            url: concat!("https://huggingface.co/", $repo, "/", $path),
            bytes: $bytes,
            sha256: $sha,
        }
    };
}

/// For captions, the first when nobody chooses.
pub const EARS: [&Model; 2] = [&BASE, &SMALL];

pub const BASE: Model = Model {
    id: "whisper-base",
    name: "Whisper base",
    about: "Quick, and right about most words that are said clearly.",
    licence: "MIT",
    maker: "OpenAI",
    files: &[
        file!(
            "onnx-community/whisper-base_timestamped",
            "resolve/608c49e61301901684bc36cac8f74b95ff6b5a8e/onnx/encoder_model_quantized.onnx",
            "encoder.onnx",
            23159167,
            "2714484ebe1bae7c1646e8eadb768bb9d415cf11763466d21f23039a29c62e6f"
        ),
        file!(
            "onnx-community/whisper-base_timestamped",
            "resolve/608c49e61301901684bc36cac8f74b95ff6b5a8e/onnx/decoder_model_merged_quantized.onnx",
            "decoder.onnx",
            53712708,
            "cf9a8d5bcddc0917a0078135b484cedcaf44f28909cd91910abd29dced9171db"
        ),
    ],
};

pub const SMALL: Model = Model {
    id: "whisper-small",
    name: "Whisper small",
    about: "Better with accents, names and other languages, and about three times as slow.",
    licence: "MIT",
    maker: "OpenAI",
    files: &[
        file!(
            "onnx-community/whisper-small_timestamped",
            "resolve/65caa70f294b46e1c33ff820aae6b16d048ab818/onnx/encoder_model_quantized.onnx",
            "encoder.onnx",
            92240498,
            "9f5635b596e6084045c7426ca6f6f99db8ce606ea895397c3b4a3c0aa3f9b070"
        ),
        file!(
            "onnx-community/whisper-small_timestamped",
            "resolve/65caa70f294b46e1c33ff820aae6b16d048ab818/onnx/decoder_model_merged_quantized.onnx",
            "decoder.onnx",
            156795750,
            "c831996a6d5a535cf17447b0d7ecc36da6b72696e6fb906852ba6136b9199abb"
        ),
    ],
};

pub const VOICE: Model = Model {
    id: "kokoro",
    name: "Kokoro",
    about: "Reads English aloud, in American voices.",
    licence: "Apache-2.0",
    maker: "hexgrad",
    files: &[
        file!(
            "onnx-community/Kokoro-82M-v1.0-ONNX",
            "resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/onnx/model_quantized.onnx",
            "model.onnx",
            92361116,
            "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478"
        ),
        file!(
            "onnx-community/Kokoro-82M-v1.0-ONNX",
            "resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/voices/af_heart.bin",
            "af_heart.bin",
            522240,
            "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b"
        ),
        file!(
            "onnx-community/Kokoro-82M-v1.0-ONNX",
            "resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/voices/am_michael.bin",
            "am_michael.bin",
            522240,
            "1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1"
        ),
    ],
};

pub const ALL: [&Model; 3] = [&BASE, &SMALL, &VOICE];

pub fn model(id: &str) -> Option<&'static Model> {
    ALL.into_iter().find(|model| model.id == id)
}

impl Model {
    pub fn bytes(&self) -> u64 {
        self.files.iter().map(|file| file.bytes).sum()
    }
}

/// The folder for the models of every canvas on this machine: the one that `CANVAS_MODELS` names, or
/// one among the person's own files that programs can fetch again.
pub fn folder(var: impl Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    let path = |name: &str| var(name).filter(|it| !it.is_empty()).map(PathBuf::from);
    if let Some(named) = path("CANVAS_MODELS") {
        return Some(named);
    }
    let own = match cfg!(windows) {
        true => path("LOCALAPPDATA"),
        false => path("XDG_CACHE_HOME").or_else(|| path("HOME").map(|home| home.join(".cache"))),
    };
    own.map(|own| own.join("canvas-models"))
}

/// The models that are on this machine.
pub struct Shelf {
    folder: PathBuf,
    /// One arrives at a time.
    arriving: Mutex<()>,
}

impl Shelf {
    pub fn new(folder: PathBuf) -> Self {
        Self { folder, arriving: Mutex::new(()) }
    }

    pub fn file(&self, model: &Model, name: &str) -> PathBuf {
        self.folder.join(model.id).join(name)
    }

    /// Whether all of a model is here. A file has its name only after it was checked.
    pub fn has(&self, model: &Model) -> bool {
        model.files.iter().all(|file| self.has_file(model, file))
    }

    fn has_file(&self, model: &Model, file: &ModelFile) -> bool {
        let about = std::fs::metadata(self.file(model, file.name));
        about.is_ok_and(|about| about.is_file() && about.len() == file.bytes)
    }

    /// How many bytes of a model are here, those of a download that has begun included.
    pub fn bytes(&self, model: &Model) -> u64 {
        let of = |file: &ModelFile| match self.has_file(model, file) {
            true => file.bytes,
            false => std::fs::metadata(self.half(model, file)).map_or(0, |it| it.len()),
        };
        model.files.iter().map(of).sum()
    }

    fn half(&self, model: &Model, file: &ModelFile) -> PathBuf {
        self.file(model, &format!("{}.part", file.name))
    }

    /// Fetch a model with the machine's own curl, which knows its proxies and certificates. What a
    /// download that broke has left is used. `go_on` gets the bytes that are here and says whether to
    /// go on.
    pub fn fetch(&self, model: &Model, go_on: &mut dyn FnMut(u64) -> bool) -> Result<(), Failed> {
        let _one = self.arriving.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        std::fs::create_dir_all(self.folder.join(model.id)).map_err(no_folder)?;
        let _alone = self.alone(&mut || go_on(self.bytes(model)))?;
        for file in model.files {
            if self.has_file(model, file) {
                continue;
            }
            let half = self.half(model, file);
            if std::fs::metadata(&half).is_ok_and(|about| about.len() >= file.bytes) {
                std::fs::remove_file(&half).map_err(no_folder)?;
            }
            self.curl(file, &half, &mut || go_on(self.bytes(model)))?;
            self.settle(model, file, &half)?;
        }
        Ok(())
    }

    /// Wait until no other program changes the folder, which all projects on this machine share. That
    /// lasts for as long as the answer is kept.
    fn alone(&self, go_on: &mut dyn FnMut() -> bool) -> Result<File, Failed> {
        let lock = File::create(self.folder.join(".lock")).map_err(no_folder)?;
        // Where a disk knows no locks, there is nothing to wait for.
        while let Err(TryLockError::WouldBlock) = lock.try_lock() {
            if !go_on() {
                return Err(Failed::Stopped);
            }
            std::thread::sleep(Duration::from_millis(150));
        }
        Ok(lock)
    }

    /// The same for a short change, which does not wait for a whole download.
    fn alone_soon(&self) -> Result<File, Failed> {
        let since = Instant::now();
        self.alone(&mut || since.elapsed() < Duration::from_secs(3)).map_err(|why| match why {
            Failed::Stopped => Failed::why(
                "another project on this machine is downloading a model now, so try again when that is done",
            ),
            why => why,
        })
    }

    fn curl(
        &self,
        file: &ModelFile,
        to: &Path,
        go_on: &mut dyn FnMut() -> bool,
    ) -> Result<(), Failed> {
        let mut command = Command::new(if cfg!(windows) { "curl.exe" } else { "curl" });
        command
            .args(["--fail", "--location", "--silent", "--show-error"])
            .args(["--proto", "=https", "--proto-redir", "=https", "--retry", "3"])
            .args(["--connect-timeout", "20", "--speed-limit", "1000", "--speed-time", "60"])
            .args(["--max-filesize", &file.bytes.to_string(), "--continue-at", "-", "--output"])
            .arg(to)
            .arg(file.url);
        no_window(&mut command);
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        let mut child = command.spawn().map_err(|e| match e.kind() {
            ErrorKind::NotFound => Failed::why("this machine has no curl to fetch it with"),
            _ => Failed::why(format!("curl did not start: {e}")),
        })?;
        loop {
            match child.try_wait() {
                Ok(Some(done)) if done.success() => return Ok(()),
                Ok(Some(done)) => {
                    let mut said = String::new();
                    let _ = child.stderr.take().map(|mut it| it.read_to_string(&mut said));
                    let host = file.url.split('/').nth(2).unwrap_or_default();
                    return Err(Failed::Because(match done.code() {
                        Some(5 | 6 | 7 | 28 | 35 | 56 | 97) => {
                            format!("{host} cannot be reached from this machine")
                        }
                        Some(22) => format!("{host} did not give the file"),
                        Some(23) => "there is no room for it on the disk".into(),
                        _ => {
                            let last = said.lines().last().unwrap_or("curl stopped");
                            last.trim_end_matches('.').to_string()
                        }
                    }));
                }
                Ok(None) if go_on() => std::thread::sleep(Duration::from_millis(150)),
                stopped => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(match stopped {
                        Err(e) => Failed::why(e),
                        _ => Failed::Stopped,
                    });
                }
            }
        }
    }

    /// Give a file its place once it is what it should be. Another one is deleted.
    fn settle(&self, model: &Model, file: &ModelFile, half: &Path) -> Result<(), Failed> {
        if fingerprint(half).map_err(Failed::why)? != file.sha256 {
            let _ = std::fs::remove_file(half);
            return Err(Failed::why("what arrived is not the file that was expected"));
        }
        std::fs::rename(half, self.file(model, file.name)).map_err(no_folder)
    }

    /// Take in a file that the person has fetched themselves, whatever it is called. The answer is the
    /// model that it is part of.
    pub fn take(&self, from: &Path) -> Result<&'static Model, Failed> {
        let _one = self.arriving.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let bytes = std::fs::metadata(from).map_err(Failed::why)?.len();
        let sized = |file: &&(&'static Model, &'static ModelFile)| file.1.bytes == bytes;
        let all: Vec<_> = ALL
            .iter()
            .flat_map(|model| model.files.iter().map(move |file| (*model, file)))
            .collect();
        let unknown = "it is not one of the files that a model is made of";
        if !all.iter().any(|it| sized(&it)) {
            return Err(Failed::why(unknown));
        }
        let print = fingerprint(from).map_err(Failed::why)?;
        let found = all.into_iter().find(|(_, file)| file.sha256 == print);
        let (model, file) = found.ok_or_else(|| Failed::why(unknown))?;
        let half = self.half(model, file);
        std::fs::create_dir_all(self.folder.join(model.id)).map_err(no_folder)?;
        let _alone = self.alone_soon()?;
        std::fs::copy(from, &half).map_err(no_folder)?;
        self.settle(model, file, &half)?;
        Ok(model)
    }

    pub fn remove(&self, model: &Model) -> Result<(), Failed> {
        let _one = self.arriving.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if !self.folder.join(model.id).exists() {
            return Ok(());
        }
        let _alone = self.alone_soon()?;
        for file in model.files {
            for path in [self.file(model, file.name), self.half(model, file)] {
                match std::fs::remove_file(path) {
                    Err(e) if e.kind() != ErrorKind::NotFound => return Err(Failed::why(e)),
                    _ => {}
                }
            }
        }
        Ok(())
    }
}

fn no_folder(e: std::io::Error) -> Failed {
    Failed::Because(format!("it cannot be kept on this machine: {e}"))
}

fn fingerprint(file: &Path) -> std::io::Result<String> {
    let mut file = File::open(file)?;
    file.seek(SeekFrom::Start(0))?;
    let mut hash = Sha256::new();
    let mut part = vec![0; 1 << 20];
    loop {
        match file.read(&mut part)? {
            0 => break,
            n => hash.write_all(&part[..n])?,
        }
    }
    Ok(hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Windows opens a console for a program that is started, unless told not to.
#[cfg(windows)]
fn no_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000);
}
#[cfg(not(windows))]
fn no_window(_: &mut Command) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_program_at_a_time_changes_the_folder() {
        let folder = std::env::temp_dir().join(format!("clip-speech-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        // Two programs have a shelf each, on the same folder.
        let [one, other] = [Shelf::new(folder.clone()), Shelf::new(folder.clone())];
        let held = one.alone(&mut || true).unwrap();
        assert!(matches!(other.alone(&mut || false), Err(Failed::Stopped)));
        drop(held);
        assert!(other.alone(&mut || false).is_ok());
        std::fs::remove_dir_all(folder).unwrap();
    }
}
