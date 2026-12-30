//! Folders that an export makes: one with a PNG of each frame, and the one file that a browser can download
//! of any of them.

use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};

use canvas_motion::{Frame, encode_png};

type Work = (PathBuf, u32, u32, Vec<u8>);

/// Files on their way into a folder. They are written beside it, so that what was there stays until all are
/// done.
pub struct Beside {
    to: PathBuf,
    part: PathBuf,
}

impl Beside {
    pub fn new(to: &Path) -> Result<Self, String> {
        let mut part = to.as_os_str().to_owned();
        part.push(format!(".{}.part", std::process::id()));
        let part = PathBuf::from(part);
        let _ = std::fs::remove_dir_all(&part);
        std::fs::create_dir_all(&part).map_err(unwritten)?;
        Ok(Self { to: to.to_owned(), part })
    }

    /// Where the files are put until all are done.
    pub fn path(&self) -> &Path {
        &self.part
    }

    /// Put the files in their place, instead of the ones of an earlier export, which `ours` tells by their
    /// names. Other files in that folder stay. When one cannot be put there, all is as it was.
    pub fn finish(self, ours: impl Fn(&str) -> bool) -> Result<(), String> {
        std::fs::create_dir_all(&self.to).map_err(unwritten)?;
        let aside = self.part.join("before");
        std::fs::create_dir(&aside).map_err(unwritten)?;
        let new = files(&self.part).map_err(unwritten)?;
        let old = files(&self.to).map_err(unwritten)?.into_iter().filter(|old| {
            let name = old.file_name();
            name.and_then(|name| name.to_str()).is_some_and(&ours)
                || new.iter().any(|new| new.file_name() == name)
        });
        let moves: Vec<_> = old.map(|old| (old, &aside)).collect();
        let moves = moves.into_iter().chain(new.iter().map(|new| (new.clone(), &self.to)));
        let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
        for (from, folder) in moves {
            let to = folder.join(from.file_name().unwrap_or_default());
            if let Err(e) = std::fs::rename(&from, &to) {
                for (from, to) in moved.iter().rev() {
                    let _ = std::fs::rename(to, from);
                }
                return Err(unwritten(e));
            }
            moved.push((from, to));
        }
        Ok(())
    }
}

/// Write one file. What was there stays until the new one is whole, and a link there is not followed.
pub fn put(to: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut part = to.as_os_str().to_owned();
    part.push(format!(".{}.part", std::process::id()));
    let part = PathBuf::from(part);
    let _ = std::fs::remove_file(&part);
    let written = std::fs::File::create_new(&part)
        .and_then(|mut file| file.write_all(bytes))
        .and_then(|()| std::fs::rename(&part, to));
    written.map_err(|e| {
        let _ = std::fs::remove_file(&part);
        format!("The file could not be written: {e}.")
    })
}

impl Drop for Beside {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.part);
    }
}

/// Pictures on their way into a folder.
pub struct Pictures {
    /// Taken when the pictures are put in their place.
    folder: Option<Beside>,
    count: u32,
    send: Option<SyncSender<Work>>,
    workers: Vec<JoinHandle<Result<(), String>>>,
}

impl Pictures {
    pub fn beside(to: &Path) -> Result<Self, String> {
        let folder = Some(Beside::new(to)?);
        // Packing a picture takes longer than drawing one.
        let count = thread::available_parallelism().map_or(2, usize::from);
        let (send, work) = sync_channel::<Work>(count);
        let work = Arc::new(Mutex::new(work));
        let start = |_| {
            let work = work.clone();
            thread::spawn(move || pack(&work))
        };
        let workers = (0..count).map(start).collect();
        Ok(Self { folder, count: 0, send: Some(send), workers })
    }

    pub fn add(&mut self, frame: &Frame) -> Result<(), String> {
        self.count += 1;
        // Video editors take a row of numbered pictures for a film.
        let folder = self.folder.as_ref().ok_or("The pictures are done.")?;
        let file = folder.path().join(format!("{:05}.png", self.count));
        let work = (file, frame.width, frame.height, frame.pixels.to_vec());
        match self.send.as_ref().map(|send| send.send(work)) {
            Some(Ok(())) => Ok(()),
            // They stop only when one of them cannot write.
            _ => Err(self.wait().err().unwrap_or_else(|| "The pictures stopped.".into())),
        }
    }

    fn wait(&mut self) -> Result<(), String> {
        self.send = None;
        let ends = self.workers.drain(..).map(|worker| {
            worker.join().unwrap_or_else(|_| Err("A picture could not be packed.".into()))
        });
        ends.collect::<Vec<_>>().into_iter().collect()
    }

    /// Put the pictures in their place.
    pub fn finish(mut self) -> Result<(), String> {
        self.wait()?;
        self.folder.take().map_or(Ok(()), |folder| folder.finish(is_ours))
    }
}

impl Drop for Pictures {
    fn drop(&mut self) {
        // Before the folder goes, which happens after this.
        let _ = self.wait();
    }
}

fn pack(work: &Mutex<Receiver<Work>>) -> Result<(), String> {
    loop {
        let next = work.lock().unwrap().recv();
        let Ok((file, width, height, pixels)) = next else { return Ok(()) };
        let frame = Frame { number: 0, width, height, pixels: &pixels };
        let png = encode_png(&frame).map_err(|e| e.to_string())?;
        std::fs::write(file, png).map_err(unwritten)?;
    }
}

fn unwritten(error: std::io::Error) -> String {
    format!("The files could not be written: {error}.")
}

/// Whether a file has a name that [`Pictures`] gives.
fn is_ours(name: &str) -> bool {
    let number = name.strip_suffix(".png").unwrap_or_default();
    number.len() == 5 && number.bytes().all(|b| b.is_ascii_digit())
}

/// The files in a folder, by name.
fn files(folder: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        if entry.file_type()?.is_file() {
            files.push(entry.path());
        }
    }
    files.sort();
    Ok(files)
}

/// The most that fits in a zip file of the plain kind, with room for its list.
const MOST: u64 = 4 << 30;

/// Whether a folder can be handed over as one zip file.
pub fn fits(folder: &Path) -> std::io::Result<bool> {
    let files = files(folder)?;
    let mut size = 0;
    for file in &files {
        size += std::fs::metadata(file)?.len() + 256;
    }
    Ok(size < MOST && files.len() <= usize::from(u16::MAX))
}

/// Hand over the files of a folder as one zip file, piece by piece. They are stored as they are, since
/// pictures and films do not get smaller. It ends early when `give` answers false, and with an error when a file
/// cannot be read or there is too much.
pub fn zip(folder: &Path, mut give: impl FnMut(Vec<u8>) -> bool) -> std::io::Result<()> {
    if !fits(folder)? {
        return Err(std::io::Error::other("the folder is too large for a zip file"));
    }
    let files = files(folder)?;
    let (mut list, mut at) = (Vec::new(), 0u32);
    for file in &files {
        // Read twice, since the sum of a film stands before it and a film can be large.
        let (mut sum, mut length) = (crc32fast::Hasher::new(), 0u32);
        pieces(file, |piece| {
            sum.update(&piece);
            length += piece.len() as u32;
            true
        })?;
        let name = file.file_name().and_then(|name| name.to_str()).unwrap_or_default();
        // Version 2.0, names in UTF-8, stored, and the first day that a zip file knows: the same files
        // give the same zip.
        let mut about = vec![20, 0, 0, 8, 0, 0, 0, 0, 0x21, 0];
        about.extend(sum.finalize().to_le_bytes());
        about.extend(length.to_le_bytes());
        about.extend(length.to_le_bytes());
        about.extend((name.len() as u16).to_le_bytes());
        about.extend([0, 0]);
        list.extend(*b"PK\x01\x02\x14\x00");
        list.extend(&about);
        // No remark, first disk, and nothing special about the file.
        list.extend([0; 10]);
        list.extend(at.to_le_bytes());
        list.extend(name.as_bytes());
        let mut out = b"PK\x03\x04".to_vec();
        out.extend(&about);
        out.extend(name.as_bytes());
        at += out.len() as u32 + length;
        if !give(out) || !pieces(file, &mut give)? {
            return Ok(());
        }
    }
    let count = (files.len() as u16).to_le_bytes();
    let mut end = list;
    let length = (end.len() as u32).to_le_bytes();
    end.extend(*b"PK\x05\x06\0\0\0\0");
    end.extend([count, count].concat());
    end.extend(length);
    end.extend(at.to_le_bytes());
    end.extend([0, 0]);
    give(end);
    Ok(())
}

/// Read a file piece by piece, until `give` answers false. Answers whether that did not happen.
fn pieces(file: &Path, mut give: impl FnMut(Vec<u8>) -> bool) -> std::io::Result<bool> {
    let mut file = std::fs::File::open(file)?;
    loop {
        let mut piece = Vec::new();
        (&mut file).take(1 << 20).read_to_end(&mut piece)?;
        if piece.is_empty() {
            return Ok(true);
        }
        if !give(piece) {
            return Ok(false);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_frames_in_the_place_of_older_ones() {
        let folder = tempfile::tempdir().unwrap();
        let to = folder.path().join("a-frames");
        std::fs::create_dir(&to).unwrap();
        for old in ["00001.png", "00009.png", "notes.txt"] {
            std::fs::write(to.join(old), "old").unwrap();
        }
        let add = |pictures: &mut Pictures, red: u8| {
            let pixels = [red, 0, 0, 128].repeat(4);
            pictures.add(&Frame { number: 0, width: 2, height: 2, pixels: &pixels }).unwrap();
        };
        let mut given_up = Pictures::beside(&to).unwrap();
        add(&mut given_up, 1);
        drop(given_up);
        assert_eq!(std::fs::read(to.join("00001.png")).unwrap(), b"old");

        let mut pictures = Pictures::beside(&to).unwrap();
        (0..30).for_each(|red| add(&mut pictures, red));
        pictures.finish().unwrap();
        let all = files(&to).unwrap();
        assert_eq!(all.len(), 31);
        assert!(std::fs::read(&all[0]).unwrap().starts_with(b"\x89PNG"));
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1);

        // One that cannot be put there leaves all as it was.
        std::fs::create_dir(to.join("00030.png.d")).unwrap();
        std::fs::remove_file(to.join("00030.png")).unwrap();
        std::fs::rename(to.join("00030.png.d"), to.join("00030.png")).unwrap();
        let before = std::fs::read(&all[0]).unwrap();
        let mut stuck = Pictures::beside(&to).unwrap();
        (0..30).for_each(|_| add(&mut stuck, 99));
        assert!(stuck.finish().is_err());
        assert_eq!(std::fs::read(&all[0]).unwrap(), before);
        assert_eq!(files(&to).unwrap().len(), 30);
        std::fs::remove_dir(to.join("00030.png")).unwrap();
        std::fs::write(to.join("00030.png"), "a").unwrap();

        let mut zipped = Vec::new();
        let give = |bytes: Vec<u8>| {
            zipped.extend(bytes);
            true
        };
        zip(&to, give).unwrap();
        assert!(zipped.starts_with(b"PK\x03\x04"));
        if std::process::Command::new("python3").arg("--version").output().is_err() {
            return;
        }
        let file = folder.path().join("a.zip");
        std::fs::write(&file, zipped).unwrap();
        let look = "import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); print(z.testzip(), len(z.namelist()), z.read('notes.txt'))";
        let said = std::process::Command::new("python3").args(["-c", look]).arg(file).output();
        let said = String::from_utf8(said.unwrap().stdout).unwrap();
        assert_eq!(said.trim(), "None 31 b'old'");
    }
    #[cfg(unix)]
    #[test]
    fn a_file_takes_the_place_of_a_link() {
        let folder = tempfile::tempdir().unwrap();
        let (to, elsewhere) = (folder.path().join("a.html"), folder.path().join("elsewhere"));
        std::os::unix::fs::symlink(&elsewhere, &to).unwrap();
        put(&to, b"new").unwrap();
        assert!(!elsewhere.exists());
        assert_eq!(std::fs::read(&to).unwrap(), b"new");
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1);
    }
}
