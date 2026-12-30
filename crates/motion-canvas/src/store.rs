//! A clip's folder on disk, read into and written from its live document.
//!
//! The folder is the source. A file is written only when what it holds changed, so one that a
//! person, Claude's own edit tools or a git pull wrote keeps its bytes until someone edits it.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::io::{ErrorKind, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use canvas_engine::Persist;
use canvas_engine::docs::{ORIGIN_DISK, write_atomic};
use canvas_engine::yrs::{ClientID, Doc, Transact};
use canvas_talk::{Posted, Request};
use clip_model::{
    BUILD, Clip, FOLDERS, FileKind, LARGEST, MANIFEST, ReadError, SCRIPT, Suggestion, code_file,
    file_kind, timeline_file,
};

use crate::history::{CLAUDE, History};
use crate::live::{self, Contents, Thread};
use crate::publish;
use crate::timeline::{self, Timeline};

type Said = HashMap<String, BTreeSet<String>>;

pub struct ClipStore {
    root: PathBuf,
    /// For each live document, by its client id, what it and the folder last agreed on (the last
    /// load, save or merge).
    base: Mutex<HashMap<ClientID, Contents>>,
    histories: Mutex<HashMap<ClientID, Arc<History>>>,
    /// Why files of an open clip could not be read, as sentences, by the clip's path.
    unread: Mutex<Said>,
    /// The same for what could not be saved.
    unsaved: Mutex<Said>,
    /// Held across a whole save or merge, so the two never interleave.
    busy: Mutex<()>,
    /// What a person asked of Claude on a page of this engine.
    pub(crate) posted: Posted,
    /// The keys of the comments that Claude was given and that still wait.
    pub(crate) delivered: Mutex<HashSet<String>>,
}

/// Keep what is wrong now, and answer with it as one error.
fn note(said: &Mutex<Said>, path: &str, problems: Vec<anyhow::Error>) -> anyhow::Result<()> {
    let problems: BTreeSet<String> = problems.iter().map(|e| format!("{e:#}.")).collect();
    let all = problems.iter().cloned().collect::<Vec<_>>().join(" ");
    said.lock().unwrap().insert(path.into(), problems);
    if all.is_empty() { Ok(()) } else { Err(anyhow::anyhow!(all)) }
}

/// A file that changed on disk after it was last read, so writing it would lose that change.
#[derive(Debug, thiserror::Error)]
#[error("{0} also changed on disk")]
struct Raced(String);

/// What one file beside `clip.json` holds.
#[derive(Clone, Debug, PartialEq)]
enum Body {
    Timeline(Timeline),
    Text(String),
    Thread(Thread),
    Suggestion(Suggestion),
}

impl Body {
    fn of(contents: &Contents, path: &str) -> Option<Self> {
        match file_kind(path)? {
            FileKind::Timeline(scene) => contents.timelines.get(scene).cloned().map(Self::Timeline),
            FileKind::Comments(id) => contents.threads.get(id).cloned().map(Self::Thread),
            FileKind::Suggestion(id) => contents.suggestions.get(id).cloned().map(Self::Suggestion),
            _ => contents.files.get(path).cloned().map(Self::Text),
        }
    }

    /// Put it in `contents` as the file at `path`, or take that file away.
    fn put(it: Option<Self>, contents: &mut Contents, path: &str) {
        match file_kind(path) {
            Some(FileKind::Timeline(scene)) => contents.timelines.remove(scene).map(drop),
            Some(FileKind::Comments(id)) => contents.threads.remove(id).map(drop),
            Some(FileKind::Suggestion(id)) => contents.suggestions.remove(id).map(drop),
            _ => contents.files.remove(path).map(drop),
        };
        // Each of these files is named after what it holds.
        let id = match file_kind(path) {
            Some(FileKind::Timeline(id) | FileKind::Comments(id) | FileKind::Suggestion(id)) => {
                id.to_string()
            }
            _ => path.to_string(),
        };
        match it {
            Some(Self::Timeline(timeline)) => drop(contents.timelines.insert(id, timeline)),
            Some(Self::Text(text)) => drop(contents.files.insert(id, text)),
            Some(Self::Thread(thread)) => drop(contents.threads.insert(id, thread)),
            Some(Self::Suggestion(it)) => drop(contents.suggestions.insert(id, it)),
            None => {}
        }
    }

    /// The file as it is written. The error reads on from the file's name.
    fn bytes(&self) -> Result<Vec<u8>, ReadError> {
        match self {
            Self::Timeline(timeline) => timeline::write(timeline).map(String::into_bytes),
            Self::Text(text) => Ok(text.clone().into_bytes()),
            Self::Thread(thread) => Ok(thread.to_file()),
            Self::Suggestion(suggestion) => Ok(suggestion.to_file()),
        }
    }

    /// Read the file at `path` in `folder`, or nothing when there is none. The error is a sentence
    /// without its full stop.
    fn read(root: &Path, folder: &Path, path: &str) -> anyhow::Result<Option<Self>> {
        let file = folder.join(path);
        anyhow::ensure!(inside(root, &file), "`{path}` leads outside the project");
        let bytes = match std::fs::metadata(&file) {
            Ok(meta) if meta.len() > LARGEST => {
                anyhow::bail!("`{path}` is larger than 1 MB, the most the canvas opens")
            }
            Ok(_) => std::fs::read(&file),
            Err(e) => Err(e),
        };
        let bytes = match bytes {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => anyhow::bail!("`{path}` could not be read: {e}"),
        };
        let wrong = |e: &dyn std::fmt::Display| anyhow::anyhow!("`{path}` {e}");
        Ok(Some(match file_kind(path) {
            Some(FileKind::Comments(_)) => {
                Self::Thread(Thread::read(&bytes).map_err(|e| wrong(&e))?)
            }
            Some(FileKind::Suggestion(_)) => {
                Self::Suggestion(Suggestion::read(&bytes).map_err(|e| wrong(&e))?)
            }
            Some(FileKind::Timeline(_)) => {
                Self::Timeline(timeline::read(&bytes).map_err(|e| wrong(&e))?)
            }
            _ => Self::Text(
                String::from_utf8(bytes)
                    .map_err(|_| anyhow::anyhow!("`{path}` is not UTF-8 text; save it as UTF-8"))?,
            ),
        }))
    }
}

impl ClipStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            base: Default::default(),
            histories: Default::default(),
            unread: Default::default(),
            unsaved: Default::default(),
            busy: Default::default(),
            posted: Default::default(),
            delivered: Default::default(),
        }
    }

    /// Keep what a person asks of Claude on a page in `state_dir`, where the listening hook finds it.
    pub fn post_in(mut self, state_dir: PathBuf) -> Self {
        self.posted = Posted::new(state_dir);
        self
    }

    /// Whether a person has changed the clip on a page, now or in an earlier session.
    pub fn touched(&self, doc: &Doc, clip: &Clip) -> bool {
        clip.touched || self.history(doc).is_some_and(|history| history.touched())
    }

    /// Why an open clip is not in step with its files, when it is not.
    pub fn problems(&self, path: &str) -> Vec<String> {
        let said =
            [&self.unread, &self.unsaved].map(|said| said.lock().unwrap().get(path).cloned());
        said.into_iter().flatten().flatten().collect()
    }

    /// Whether the last save of the clip left something out.
    pub fn is_unsaved(&self, path: &str) -> bool {
        self.unsaved.lock().unwrap().get(path).is_some_and(|said| !said.is_empty())
    }

    /// Write clip.json as `doc` has it over one that cannot be read, and name the file that keeps the
    /// damaged one, if there was one.
    pub fn save_over(&self, path: &str, doc: &Doc) -> anyhow::Result<Option<String>> {
        let _busy = self.busy.lock().unwrap();
        let folder = self.root.join(path);
        let file = folder.join(MANIFEST);
        anyhow::ensure!(inside(&self.root, &file), "`{path}` leads outside the project");
        let bytes = std::fs::read(&file)?;
        match Clip::read(&bytes) {
            // It was put right in the meantime, and the next save merges it.
            Ok(_) => return Ok(None),
            Err(ReadError::Newer(_)) => {
                anyhow::bail!("`{MANIFEST}` was written by a newer version of motion-canvas")
            }
            Err(ReadError::Broken(_)) => {}
        }
        let names = (1..).map(|n| match n {
            1 => "clip.damaged.json".to_string(),
            n => format!("clip.damaged-{n}.json"),
        });
        let mut names = names.filter(|name| !folder.join(name).exists());
        let kept = names.next().unwrap_or_default();
        write_atomic(&folder.join(&kept), &bytes)?;
        write_atomic(&file, &self.contents(doc)?.clip.to_file())?;
        Ok(Some(kept))
    }

    /// The whole clip as `doc` has it, with lists in the order the files have them.
    pub fn contents(&self, doc: &Doc) -> anyhow::Result<Contents> {
        live::read(&doc.transact(), self.base(doc).as_ref())
    }

    /// The undo stack of an open clip.
    pub fn history(&self, doc: &Doc) -> Option<Arc<History>> {
        self.histories.lock().unwrap().get(&doc.client_id()).cloned()
    }

    fn base(&self, doc: &Doc) -> Option<Contents> {
        self.base.lock().unwrap().get(&doc.client_id()).cloned()
    }

    fn set_base(&self, doc: &Doc, contents: Contents) {
        self.base.lock().unwrap().insert(doc.client_id(), contents);
    }

    /// Read the folder, and keep why something in it could not be read.
    fn read(&self, path: &str, known: Option<&Contents>) -> (Option<Contents>, anyhow::Result<()>) {
        let (contents, problems) = read_folder(&self.root, path, known);
        (contents, note(&self.unread, path, problems))
    }

    /// Make the folder of a new clip. When its live document is still open from a clip that was there
    /// before, that one becomes the new clip, and nothing of the old one stays.
    /// With `over`, an empty clip that is there makes way for it.
    pub fn make(
        &self,
        path: &str,
        clip: &Contents,
        open: Option<&Doc>,
        over: bool,
    ) -> std::io::Result<()> {
        let _busy = self.busy.lock().unwrap();
        let folder = self.root.join(path);
        let mut was = Vec::new();
        if over && self.empty(path, open).is_some() {
            for file in [SCRIPT, MANIFEST].map(|name| folder.join(name)) {
                if let Ok(bytes) = std::fs::read(&file) {
                    std::fs::remove_file(&file)?;
                    was.push((file, bytes));
                }
            }
        }
        if let Err(e) = create(&self.root, &folder, clip) {
            for (file, bytes) in was {
                let _ = write_atomic(&file, &bytes);
            }
            return Err(e);
        }
        if let Some(doc) = open {
            self.make_folders(path);
            if let (Some(contents), _) = self.read(path, None) {
                live::replace(&mut doc.transact_mut_with(CLAUDE), &contents);
                if let Some(history) = self.history(doc) {
                    history.forget();
                }
                self.set_base(doc, contents);
            }
        }
        Ok(())
    }

    /// A clip that nobody has put anything in yet, or nothing when there is something in it.
    pub fn empty(&self, path: &str, open: Option<&Doc>) -> Option<Contents> {
        let there = self.read(path, None).0?;
        let live = open.and_then(|doc| live::read(&doc.transact(), Some(&there)).ok());
        let nothing = |it: &Contents| {
            it.clip.scenes.is_empty()
                && it.clip.audio.is_empty()
                && it.threads.is_empty()
                && it.suggestions.is_empty()
                && it.timelines.is_empty()
                && it.files.iter().all(|(file, text)| file == SCRIPT && says_nothing(text))
        };
        (nothing(&there) && live.as_ref().is_none_or(nothing)).then(|| live.unwrap_or(there))
    }

    /// The watcher can only follow a folder that is there.
    fn make_folders(&self, path: &str) {
        for name in FOLDERS.map(|name| self.root.join(path).join(name)) {
            if inside(&self.root, &name) {
                let _ = std::fs::create_dir_all(name);
            }
        }
    }

    /// Write what differs from the files, and add the files written to `written`. A file that
    /// changed since it was last read, or that cannot be read, is left alone. The rest is saved.
    fn write(&self, path: &str, doc: &Doc, written: &mut Vec<PathBuf>) -> Vec<anyhow::Error> {
        let folder = self.root.join(path);
        let (Some(mut base), mut problems) = (self.base(doc), Vec::new()) else {
            return vec![anyhow::anyhow!("{path} was not loaded")];
        };
        let mut now = match live::read(&doc.transact(), Some(&base)) {
            Ok(now) => now,
            Err(e) => return vec![e],
        };
        if !now.clip.touched && self.touched(doc, &now.clip) {
            now.clip.touched = true;
            let key = (live::CLIP, "touched".to_string());
            live::set_value(&mut doc.transact_mut_with(ORIGIN_DISK), &key, Some("true"));
        }
        let threads = base.threads.clone();
        let save = |file: &str, bytes: Vec<u8>, written: &mut Vec<PathBuf>| {
            anyhow::ensure!(
                file == MANIFEST || bytes.len() as u64 <= LARGEST,
                "a change is not saved, because `{file}` is now larger than 1 MB, the most the canvas opens"
            );
            let file = folder.join(file);
            write_atomic(&file, &bytes)?;
            written.push(file);
            anyhow::Ok(())
        };
        let listed = live::paths(&base);
        let there = std::fs::read(folder.join(MANIFEST)).ok();
        let there = there.and_then(|bytes| Clip::read(&bytes).ok());
        // The files of scenes that only the document has. One with its name on disk is left over from
        // a scene that is gone, and not a change to this one.
        let known = |scene: &str| {
            [Some(&base.clip), there.as_ref()]
                .iter()
                .flatten()
                .any(|clip| clip.scene(scene).is_some())
        };
        let new: BTreeSet<String> = live::paths(&now)
            .into_iter()
            .filter(|file| match file_kind(file) {
                Some(FileKind::Code(scene) | FileKind::Timeline(scene)) => !known(scene),
                _ => false,
            })
            .collect();
        let mut saved = BTreeMap::new();
        // The scenes first, so clip.json never lists one whose code is still to come.
        for file in live::paths(&now) {
            let (mut ours, was) = (Body::of(&now, &file), Body::of(&base, &file));
            // A page can put anything in the live clip. What is no part of a timeline is left out.
            if let Some(Body::Timeline(ours)) = &mut ours {
                let was = match &was {
                    Some(Body::Timeline(was)) => Some(was),
                    _ => None,
                };
                problems.extend(
                    timeline::mend(ours, was)
                        .into_iter()
                        .map(|e| anyhow::anyhow!("a change is not saved, because `{file}` {e}")),
                );
            }
            let result = match Body::read(&self.root, &folder, &file) {
                // There is nothing to save there, and reading it has said what is wrong.
                Err(_) if ours == was => Ok(()),
                Err(e) => Err(anyhow::anyhow!("a change is not saved, because {e}")),
                Ok(there) if there == ours => Ok(()),
                Ok(there) if there.is_some() && there != was && !new.contains(&file) => {
                    Err(Raced(file.clone()).into())
                }
                Ok(_) => match ours.as_ref().map(Body::bytes).transpose() {
                    Ok(bytes) => save(&file, bytes.unwrap_or_default(), written),
                    Err(e) => Err(anyhow::anyhow!("a change is not saved, because `{file}` {e}")),
                },
            };
            match result {
                // The folder has a new scene once clip.json names it. Until then a merge would not
                // find the scene there, and take it for one that was removed.
                Ok(()) if new.contains(&file) => drop(saved.insert(file, ours)),
                Ok(()) => Body::put(ours, &mut base, &file),
                Err(e) => problems.push(e),
            }
        }
        let read = std::fs::read(folder.join(MANIFEST));
        let result = match read.map(|bytes| Clip::read(&bytes)) {
            Ok(Ok(there)) if there == now.clip => Ok(()),
            Ok(Ok(there)) if there != base.clip => Err(Raced(MANIFEST.into()).into()),
            // Someone is in the middle of something there, or a newer version wrote it.
            Ok(Err(e)) => Err(anyhow::anyhow!("changes are not saved, because `{MANIFEST}` {e}")),
            Err(e) if e.kind() != ErrorKind::NotFound => Err(e.into()),
            _ => save(MANIFEST, now.clip.to_file(), written),
        };
        match result {
            // What the clip no longer has goes last, once clip.json no longer names it.
            Ok(()) => {
                let gone = listed.difference(&live::paths(&now)).cloned().collect::<Vec<_>>();
                for file in gone {
                    let was = Body::of(&base, &file);
                    match Body::read(&self.root, &folder, &file) {
                        Ok(there) if there.is_some() && there == was => {
                            let _ = std::fs::remove_file(folder.join(&file));
                        }
                        // It changed since, so it stays as a file of nobody's.
                        _ => {}
                    }
                    Body::put(None, &mut base, &file);
                }
                for file in new {
                    // One that could not be saved is tried again, over what is there now.
                    let there = saved
                        .remove(&file)
                        .unwrap_or_else(|| Body::read(&self.root, &folder, &file).ok().flatten());
                    Body::put(there, &mut base, &file);
                }
                base.clip = now.clip;
            }
            Err(e) => problems.push(e),
        }
        // Once they are in their files, where Claude's hook can count on them.
        self.posted.saved(path, &threads, &base.threads, |anchor| anchor.scene.as_deref());
        let mut delivered = self.delivered.lock().unwrap();
        for (id, was) in &threads {
            // Opened again, or worded as it was before, it is given again.
            let key = |thread| Request::new(path, id, thread, None).key;
            let waits = base.threads.get(id).filter(|thread| thread.needs_claude());
            if waits.map(key) != Some(key(was)) {
                delivered.remove(&key(was));
            }
        }
        drop(delivered);
        self.set_base(doc, base);
        problems
    }

    /// Bring what changed on disk into the document. Whatever can be read is merged, also when
    /// something beside it cannot.
    fn merge(&self, path: &str, doc: &Doc) -> anyhow::Result<()> {
        let Some(base) = self.base(doc) else { anyhow::bail!("{path} was not loaded") };
        let (disk, problems) = self.read(path, Some(&base));
        if let Some(mut disk) = disk {
            let mut txn = doc.transact_mut_with(ORIGIN_DISK);
            live::merge(&mut txn, &base, &disk);
            // A file that the clip no longer has, but that changed on disk, was not agreed on. The
            // next save then sees that it changed, and leaves it there.
            let kept = live::read(&txn, Some(&base)).map(|now| live::paths(&now));
            drop(txn);
            for file in live::paths(&base).difference(&kept.unwrap_or_default()) {
                let was = Body::of(&base, file);
                if Body::of(&disk, file).is_some_and(|there| Some(&there) != was.as_ref()) {
                    Body::put(was, &mut disk, file);
                }
            }
            self.set_base(doc, disk);
        }
        problems
    }
}

/// Make the folder of a new clip, unless one is there by now. It never writes over a file.
/// Whether a script has its title at the most.
fn says_nothing(script: &str) -> bool {
    script.lines().all(|line| line.trim().is_empty() || line.starts_with("# "))
}

fn create(root: &Path, folder: &Path, new: &Contents) -> std::io::Result<()> {
    let mut files = Vec::new();
    for path in live::paths(new) {
        let body = Body::of(new, &path).expect("a path is of something it holds");
        files.push((path, body.bytes().map_err(std::io::Error::other)?));
    }
    // Last, so that it never names a scene whose code is still to come.
    files.push((MANIFEST.into(), new.clip.to_file()));
    std::fs::create_dir_all(folder)?;
    if folder.join(MANIFEST).exists() {
        return Err(ErrorKind::AlreadyExists.into());
    }
    let mut made: Vec<PathBuf> = Vec::new();
    let mut write = |path: &str, bytes: &[u8]| {
        let file = folder.join(path);
        // A folder that is there already can be a link to somewhere else.
        if !inside(root, &file) {
            let why = format!("`{path}` leads outside the project");
            return Err(std::io::Error::other(why));
        }
        std::fs::create_dir_all(file.parent().unwrap_or(folder))?;
        let mut open = std::fs::File::create_new(&file)?;
        made.push(file);
        open.write_all(bytes)
    };
    let written = files.iter().try_for_each(|(path, bytes)| write(path, bytes));
    if written.is_err() {
        // Half a clip would be in the way of the next try.
        for file in made {
            let _ = std::fs::remove_file(file);
        }
        return written;
    }
    let ignore = folder.join(".gitignore");
    if !ignore.exists() {
        std::fs::write(ignore, format!("/{BUILD}/\n"))?;
    }
    Ok(())
}

/// Read a clip's folder in the project at `root`, with what `known` has standing in for a file that
/// cannot be read now. Nothing when there is no `clip.json` to go by.
pub fn read_folder(
    root: &Path,
    path: &str,
    known: Option<&Contents>,
) -> (Option<Contents>, Vec<anyhow::Error>) {
    let folder = root.join(path);
    let mut problems = Vec::new();
    let clip = match read_clip(root, &folder) {
        Ok(clip) => clip,
        Err(e) => {
            problems.push(e);
            let Some(known) = known else { return (None, problems) };
            known.clip.clone()
        }
    };
    let mut files: BTreeSet<String> = BTreeSet::from([SCRIPT.into()]);
    for scene in &clip.scenes {
        files.extend([code_file(&scene.id), timeline_file(&scene.id)]);
    }
    for name in FOLDERS.iter().filter(|name| **name != "scenes") {
        for entry in std::fs::read_dir(folder.join(name)).into_iter().flatten().flatten() {
            let Some(file) = entry.file_name().to_str().map(|file| format!("{name}/{file}")) else {
                continue;
            };
            if file_kind(&file).is_some() {
                files.insert(file);
            }
        }
    }
    let mut out = Contents::bare(clip);
    for file in files {
        let known = || known.and_then(|known| Body::of(known, &file));
        let body = match Body::read(root, &folder, &file) {
            // A scene's files can be gone for a moment, halfway through a git checkout. A scene goes
            // when clip.json says so, and until then it keeps them.
            Ok(None) if file.starts_with("scenes/") => known(),
            Ok(body) => body,
            Err(e) => {
                problems.push(e);
                known()
            }
        };
        if body.is_some() {
            Body::put(body, &mut out, &file);
        }
    }
    (Some(out), problems)
}

/// The comment threads of a clip that may not be open, and why others cannot be read, both by id.
pub fn read_threads(
    root: &Path,
    path: &str,
) -> (BTreeMap<String, Thread>, BTreeMap<String, String>) {
    let folder = root.join(path);
    let (mut threads, mut unread) = (BTreeMap::new(), BTreeMap::new());
    for entry in std::fs::read_dir(folder.join("comments")).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let Some(file) = name.to_str().map(|name| format!("comments/{name}")) else { continue };
        let Some(FileKind::Comments(id)) = file_kind(&file) else { continue };
        match Body::read(root, &folder, &file) {
            Ok(Some(Body::Thread(thread))) => drop(threads.insert(id.to_string(), thread)),
            Ok(_) => {}
            Err(e) => drop(unread.insert(id.to_string(), e.to_string())),
        }
    }
    (threads, unread)
}

fn read_clip(root: &Path, folder: &Path) -> anyhow::Result<Clip> {
    let file = folder.join(MANIFEST);
    anyhow::ensure!(inside(root, &file), "`{MANIFEST}` leads outside the project");
    let bytes =
        std::fs::read(file).map_err(|e| anyhow::anyhow!("`{MANIFEST}` could not be read: {e}"))?;
    Clip::read(&bytes).map_err(|e| anyhow::anyhow!("`{MANIFEST}` {e}"))
}

/// Whether `path`, which may not be there yet, is really inside `root`, links followed.
pub fn inside(root: &Path, path: &Path) -> bool {
    let there = path.ancestors().find_map(|p| p.canonicalize().ok());
    there.zip(root.canonicalize().ok()).is_some_and(|(there, root)| there.starts_with(root))
}

impl Persist for ClipStore {
    fn load(&self, path: &str, doc: &Doc) -> anyhow::Result<()> {
        let (contents, problems) = self.read(path, None);
        let Some(contents) = contents else { return problems };
        self.make_folders(path);
        live::fill(&mut doc.transact_mut_with(ORIGIN_DISK), &contents);
        let history = Arc::new(History::follow(doc)?);
        self.histories.lock().unwrap().insert(doc.client_id(), history);
        self.set_base(doc, contents);
        publish::show(doc, &self.root, &self.root.join(path));
        Ok(())
    }

    fn save(&self, path: &str, doc: &Doc) -> anyhow::Result<Vec<PathBuf>> {
        let _busy = self.busy.lock().unwrap();
        let mut written = Vec::new();
        let mut problems = self.write(path, doc, &mut written);
        // The engine merges the files before it saves, so one that differs from what was last read
        // was written this very moment. The engine may not come back for it, since this can be the
        // last save before it stops.
        for _ in 0..3 {
            if !problems.iter().any(|e| e.is::<Raced>()) {
                break;
            }
            // One that fails has still merged every file it could read.
            let _ = self.merge(path, doc);
            problems = self.write(path, doc, &mut written);
        }
        note(&self.unsaved, path, problems).map(|()| written)
    }

    fn watch_paths(&self, path: &str) -> Vec<PathBuf> {
        let folder = self.root.join(path);
        let folders = FOLDERS.map(|name| folder.join(name));
        let files = [folder.join(MANIFEST), folder.join(SCRIPT)];
        files.into_iter().chain(folders).chain(publish::watched(&folder)).collect()
    }

    fn merge_from_disk(&self, path: &str, doc: &Doc, _changed: &[PathBuf]) -> anyhow::Result<()> {
        let _busy = self.busy.lock().unwrap();
        anyhow::ensure!(self.base(doc).is_some(), "{path} was not loaded");
        // A file that cannot be read is dealt with too: it is kept as it is, `problems` says why, and
        // it is read again when it changes. An error would only make every save wait for it.
        let _ = self.merge(path, doc);
        publish::show(doc, &self.root, &self.root.join(path));
        Ok(())
    }
}
