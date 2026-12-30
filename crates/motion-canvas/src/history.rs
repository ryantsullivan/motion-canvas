//! One undo stack for a clip, across everyone who changes it: a tool call, a drag on the canvas or an
//! edit of the files on disk is one step, and undo takes back the latest whoever made it.
//!
//! Every change to the document passes here in order, so when a step is taken back the document
//! still holds what the step left, and undo restores exactly what was there before it.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use canvas_engine::docs::ORIGIN_DISK;
use canvas_engine::yrs::{Doc, ReadTxn, Transact, TransactionMut};
use serde::{Deserialize, Serialize};

use crate::live::{self, Snap};
use crate::{code, text};

/// The origin of Claude's changes in the live document.
pub const CLAUDE: &str = "claude";
/// The origin of what a person does through the engine, such as accepting a suggestion.
pub const PERSON: &str = "person";
/// The origin of an undo or a redo.
const STEP: &str = "step";

/// Changes that a page makes to the same things within this time are one step: a word being typed,
/// or a bar being dragged.
const TOGETHER: Duration = Duration::from_millis(700);

/// How far back undo goes, in steps and in bytes.
const MAX_STEPS: usize = 500;
const MAX_BYTES: usize = 64 << 20;

/// Who made a change.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Author {
    /// On the canvas.
    Person,
    /// With a tool.
    Claude,
    /// In the files, with an editor, git or Claude's own edit tools.
    Files,
}

type Change = (Option<String>, Option<String>);

#[derive(Clone, Debug)]
struct Step {
    author: Author,
    origin: Vec<u8>,
    at: Instant,
    values: BTreeMap<(&'static str, String), Change>,
    files: BTreeMap<String, Change>,
}

/// What an undo or a redo did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Taken {
    /// Who had made the change.
    pub author: Author,
    /// The scenes it touched.
    pub scenes: Vec<String>,
}

/// What can be done now.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Depth {
    pub undo: usize,
    pub redo: usize,
}

#[derive(Default)]
struct Stacks {
    now: Snap,
    undo: Vec<Step>,
    redo: Vec<Step>,
    touched: bool,
}

/// What a step can hold. What people say is not taken back by an undo, and neither is that they
/// changed something.
fn undoable(txn: &impl ReadTxn) -> Snap {
    let mut snap = Snap::read(txn);
    let said = |map: &str, key: &str| {
        [live::THREADS, live::COMMENTS].contains(&map) || (map == live::CLIP && key == "touched")
    };
    snap.values.retain(|(map, key), _| !said(map, key));
    snap
}

pub struct History {
    doc: Doc,
    stacks: Arc<Mutex<Stacks>>,
}

impl History {
    /// Whether a person has changed the clip on a page since it was opened.
    pub fn touched(&self) -> bool {
        self.stacks.lock().unwrap().touched
    }

    /// Follow a document from here on, for as long as it is open.
    pub fn follow(doc: &Doc) -> anyhow::Result<Self> {
        let now = undoable(&doc.transact());
        let stacks = Arc::new(Mutex::new(Stacks { now, ..Default::default() }));
        let watched = stacks.clone();
        doc.observe_after_transaction("history", move |txn| watched.lock().unwrap().saw(txn))
            .map_err(|e| anyhow::anyhow!("could not follow the clip's changes: {e}"))?;
        Ok(Self { doc: doc.clone(), stacks })
    }

    pub fn depth(&self) -> Depth {
        let stacks = self.stacks.lock().unwrap();
        Depth { undo: stacks.undo.len(), redo: stacks.redo.len() }
    }

    /// Take back the latest step, or return `None` when there is none.
    pub fn undo(&self) -> Option<Taken> {
        self.step(true, None)
    }

    /// Take back the latest step if it is by `author`. What came after an older one builds on it.
    pub fn undo_by(&self, author: Author) -> Option<Taken> {
        self.step(true, Some(author))
    }

    /// Do again what was last taken back.
    pub fn redo(&self) -> Option<Taken> {
        self.step(false, None)
    }

    /// The clip is a new one: what came before cannot be undone or done again, and nobody has changed it.
    pub fn forget(&self) {
        let mut stacks = self.stacks.lock().unwrap();
        stacks.undo.clear();
        stacks.redo.clear();
        stacks.touched = false;
    }

    fn step(&self, back: bool, by: Option<Author>) -> Option<Taken> {
        // The transaction comes first, as it does for every change that is seen, so nothing gets in
        // between and the two locks are always taken in one order.
        let mut txn = self.doc.transact_mut_with(STEP);
        let mut stacks = self.stacks.lock().unwrap();
        let steps = if back { &mut stacks.undo } else { &mut stacks.redo };
        let step = steps.pop_if(|step| by.is_none_or(|by| step.author == by))?;
        let to = |change: &Change| if back { change.0.clone() } else { change.1.clone() };
        for (key, change) in &step.values {
            live::set_value(&mut txn, key, to(change).as_deref());
        }
        for (path, change) in &step.files {
            live::set_file(&mut txn, path, to(change).as_deref());
        }
        let taken = Taken { author: step.author, scenes: step.scenes() };
        if back {
            stacks.redo.push(step)
        } else {
            stacks.undo.push(step)
        }
        // The change is seen when the transaction ends, right after.
        drop(stacks);
        Some(taken)
    }
}

/// Whether a file changed only in the ids of elements, as when a comment is put on one without.
fn only_ids((was, now): &Change) -> bool {
    was.as_ref().zip(now.as_ref()).is_some_and(|(was, now)| code::same_but_ids(was, now))
}

impl Stacks {
    /// Elements were given ids, which is no step of its own. The steps get them too, so that an undo
    /// does not take them back.
    fn keep_ids(&mut self, files: &BTreeMap<String, Change>) {
        for step in self.undo.iter_mut().chain(&mut self.redo) {
            for (path, (from, to)) in &mut step.files {
                let Some((Some(was), Some(now))) = files.get(path) else { continue };
                for side in [from, to].into_iter().flatten() {
                    if let Some(merged) = text::merge_both(was, side, now) {
                        *side = merged;
                    }
                }
            }
        }
    }

    fn saw(&mut self, txn: &TransactionMut) {
        let now = undoable(txn);
        if now == self.now {
            return;
        }
        let was = std::mem::replace(&mut self.now, now);
        let origin = txn.origin().map(|o| o.as_ref().to_vec()).unwrap_or_default();
        if origin == STEP.as_bytes() {
            // The next change is a step of its own, also when it is to the same thing.
            if let Some(last) = self.undo.last_mut() {
                last.origin.clear();
            }
            return;
        }
        let author = match &*origin {
            o if o == ORIGIN_DISK.as_bytes() => Author::Files,
            o if o == CLAUDE.as_bytes() => Author::Claude,
            _ => Author::Person,
        };
        let (values, files) =
            (changes(&was.values, &self.now.values), changes(&was.files, &self.now.files));
        if author == Author::Person && values.is_empty() && files.values().all(only_ids) {
            return self.keep_ids(&files);
        }
        self.touched |= author == Author::Person;
        let step = Step { author, origin, at: Instant::now(), values, files };
        self.redo.clear();
        match self.undo.last_mut() {
            Some(last) if last.takes(&step) => last.extend(step),
            _ => self.undo.push(step),
        }
        let mut bytes: usize = self.undo.iter().map(Step::bytes).sum();
        while self.undo.len() > MAX_STEPS || (bytes > MAX_BYTES && self.undo.len() > 1) {
            bytes -= self.undo.remove(0).bytes();
        }
    }
}

fn changes<K: Clone + Ord>(
    was: &BTreeMap<K, String>,
    now: &BTreeMap<K, String>,
) -> BTreeMap<K, Change> {
    let keys: BTreeSet<&K> = was.keys().chain(now.keys()).collect();
    keys.into_iter()
        .filter(|key| was.get(key) != now.get(key))
        .map(|key| (key.clone(), (was.get(key).cloned(), now.get(key).cloned())))
        .collect()
}

impl Step {
    /// Whether `next` carries on what this step does.
    fn takes(&self, next: &Self) -> bool {
        self.author == Author::Person
            && !self.origin.is_empty()
            && self.origin == next.origin
            && next.at - self.at < TOGETHER
            && self.values.keys().eq(next.values.keys())
            && self.files.keys().eq(next.files.keys())
    }

    fn extend(&mut self, next: Self) {
        self.at = next.at;
        for (key, (_, to)) in next.values {
            self.values.entry(key).and_modify(|change| change.1 = to);
        }
        for (path, (_, to)) in next.files {
            self.files.entry(path).and_modify(|change| change.1 = to);
        }
    }

    fn bytes(&self) -> usize {
        let size = |(a, b): &Change| [a, b].into_iter().flatten().map(String::len).sum::<usize>();
        self.values.values().chain(self.files.values()).map(size).sum()
    }

    fn scenes(&self) -> Vec<String> {
        let values = self.values.keys().filter_map(|(map, key)| match *map {
            live::SCENES => Some(key.as_str()),
            live::TIMELINES | live::TRACKS => key.split('/').next(),
            _ => None,
        });
        let files = self.files.keys().filter_map(|path| match clip_model::file_kind(path) {
            Some(clip_model::FileKind::Code(scene)) => Some(scene),
            _ => None,
        });
        values.chain(files).collect::<BTreeSet<_>>().into_iter().map(String::from).collect()
    }
}
