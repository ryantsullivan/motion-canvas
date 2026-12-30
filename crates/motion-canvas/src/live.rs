//! How a clip lives in its yrs document, shared by the tools and every canvas page. The maps are
//! described in `docs/FORMAT.md`, under "The live clip".

use std::collections::{BTreeMap, BTreeSet};

use canvas_engine::yrs::{
    Any, GetString, Map, Out, ReadTxn, TextPrelim, TextRef, TransactionMut, WriteTxn,
};
use clip_model::{
    Anchor, Clip, Cue, Extra, FileKind, Scene, Suggestion, comment_file, file_kind, is_plain_id,
    suggestion_file, timeline_file,
};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::text;
use crate::timeline::{self, TRACKS as TRACKS_FIELD, Timeline};

pub const CLIP: &str = "clip";
pub const SCENES: &str = "scenes";
pub const AUDIO: &str = "audio";
pub const TIMELINES: &str = "timelines";
pub const TRACKS: &str = "tracks";
pub const THREADS: &str = "threads";
pub const COMMENTS: &str = "comments";
pub const SUGGESTIONS: &str = "suggestions";
pub const FILES: &str = "files";

/// Every map whose values are JSON.
const MAPS: [&str; 8] = [CLIP, SCENES, AUDIO, TIMELINES, TRACKS, THREADS, COMMENTS, SUGGESTIONS];

/// The fields of `clip.json` that are lists of things with an id. Their order is in `clip` under the
/// same name, and each thing is in a map of its own.
const LISTS: [&str; 2] = [SCENES, AUDIO];

/// A comment thread of a clip.
pub type Thread = canvas_talk::Thread<Anchor>;

/// A whole clip: what its folder holds.
#[derive(Clone, Debug, PartialEq)]
pub struct Contents {
    pub clip: Clip,
    /// The timelines by scene. One whose file is missing is not here.
    pub timelines: BTreeMap<String, Timeline>,
    /// The texts by path: scenes' code, the script, captions and rows.
    pub files: BTreeMap<String, String>,
    /// The comment threads by id.
    pub threads: BTreeMap<String, Thread>,
    /// The changes that Claude suggests, by id.
    pub suggestions: BTreeMap<String, Suggestion>,
}

impl Contents {
    pub fn bare(clip: Clip) -> Self {
        Self {
            clip,
            timelines: BTreeMap::new(),
            files: BTreeMap::new(),
            threads: BTreeMap::new(),
            suggestions: BTreeMap::new(),
        }
    }
}

/// Everything the document holds, as it holds it: JSON texts by map and key, and texts by path. Two
/// of these are compared to find what changed.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Snap {
    pub values: BTreeMap<(&'static str, String), String>,
    pub files: BTreeMap<String, String>,
}

fn text_of(value: &impl Serialize) -> String {
    serde_json::to_string(value).expect("a clip is always JSON")
}

impl Snap {
    pub fn of(contents: &Contents) -> Self {
        let Contents { clip, timelines, files, threads, suggestions } = contents;
        let mut values = BTreeMap::new();
        let Ok(Value::Object(mut fields)) = serde_json::to_value(clip) else {
            unreachable!("a clip is an object")
        };
        for list in LISTS {
            // Without any, the file leaves the field out.
            let Some(Value::Array(things)) = fields.get_mut(list).map(Value::take) else {
                continue;
            };
            let mut order = Vec::new();
            for thing in things {
                let id = thing["id"].as_str().unwrap_or_default().to_string();
                values.insert((list, id.clone()), thing.to_string());
                order.push(id);
            }
            fields.insert(list.into(), json!(order));
        }
        for (name, value) in fields {
            values.insert((CLIP, name), value.to_string());
        }
        for (scene, timeline) in timelines {
            for (field, value) in timeline {
                match value {
                    Value::Object(tracks) if field == TRACKS_FIELD => {
                        for (element, track) in tracks {
                            values.insert((TRACKS, format!("{scene}/{element}")), text_of(track));
                        }
                    }
                    value => {
                        values.insert((TIMELINES, format!("{scene}/{field}")), value.to_string());
                    }
                }
            }
        }
        for (id, thread) in threads {
            for comment in &thread.comments {
                values.insert((COMMENTS, format!("{id}/{}", comment.id)), text_of(comment));
            }
            // The comments are one by one, so that two answers at once both stay.
            let mut head = json!(thread);
            head.as_object_mut().map(|head| head.shift_remove("comments"));
            values.insert((THREADS, id.clone()), head.to_string());
        }
        for (id, suggestion) in suggestions {
            values.insert((SUGGESTIONS, id.clone()), text_of(suggestion));
        }
        Self { values, files: files.clone() }
    }

    pub fn read(txn: &impl ReadTxn) -> Self {
        let mut out = Self::default();
        for map in MAPS {
            let Some(values) = txn.get_map(map) else { continue };
            for (key, value) in values.iter(txn) {
                if let Out::Any(Any::String(s)) = value {
                    out.values.insert((map, key.to_string()), s.to_string());
                }
            }
        }
        if let Some(files) = txn.get_map(FILES) {
            for (path, value) in files.iter(txn) {
                if let Out::YText(text) = value {
                    out.files.insert(path.to_string(), text.get_string(txn));
                }
            }
        }
        out
    }

    /// The clip it holds, with fields and tracks in the order `like` has them and new ones after.
    /// What belongs to no scene of the clip is left out.
    pub fn contents(&self, like: Option<&Contents>) -> anyhow::Result<Contents> {
        let clip = self.clip(like.map(|like| &like.clip))?;
        let mut timelines: BTreeMap<String, Timeline> = BTreeMap::new();
        for ((map, key), value) in &self.values {
            let Some((scene, name)) = key.split_once('/') else { continue };
            if ![TIMELINES, TRACKS].contains(map) || clip.scene(scene).is_none() {
                continue;
            }
            // The tracks have a map of their own, and a page can write any key.
            if *map == TIMELINES && name == TRACKS_FIELD {
                continue;
            }
            let value: Value = parse(map, key, value)?;
            let timeline = timelines.entry(scene.into()).or_insert_with(timeline::empty);
            match *map == TRACKS {
                true => timeline[TRACKS_FIELD][name] = value,
                false => drop(timeline.insert(name.into(), value)),
            }
        }
        for (scene, timeline) in &mut timelines {
            if let Some(was) = like.and_then(|like| like.timelines.get(scene)) {
                order_like(timeline, was);
                if let (Some(Value::Object(tracks)), Some(Value::Object(was))) =
                    (timeline.get_mut(TRACKS_FIELD), was.get(TRACKS_FIELD))
                {
                    order_like(tracks, was);
                }
            }
            *timeline = timeline::as_written(std::mem::take(timeline));
        }
        let belongs = |path: &str| match file_kind(path) {
            Some(FileKind::Code(scene)) => clip.scene(scene).is_some(),
            Some(FileKind::Text | FileKind::Part(_)) => true,
            // A page can write any key, and only these name files a clip has.
            _ => false,
        };
        let files = self.files.iter().filter(|(path, _)| belongs(path));
        let files = files.map(|(path, text)| (path.clone(), text.clone())).collect();
        let (threads, suggestions) = (self.threads()?, BTreeMap::new());
        let mut out = Contents { clip, timelines, files, threads, suggestions };
        for (map, id, value) in self.of_map(SUGGESTIONS).filter(|(_, id, _)| is_plain_id(id)) {
            out.suggestions.insert(id.into(), parse(map, id, value)?);
        }
        Ok(out)
    }

    fn threads(&self) -> anyhow::Result<BTreeMap<String, Thread>> {
        let mut out = BTreeMap::new();
        for (map, id, value) in self.of_map(THREADS).filter(|(_, id, _)| is_plain_id(id)) {
            out.insert(id.to_string(), parse::<Thread>(map, id, value)?);
        }
        for (map, key, value) in self.of_map(COMMENTS) {
            // A comment on a thread that somebody has just deleted goes with it.
            let thread = key.split_once('/').and_then(|(thread, _)| out.get_mut(thread));
            if let Some(thread) = thread {
                thread.comments.push(parse(map, key, value)?);
            }
        }
        out.values_mut().for_each(Thread::settle);
        Ok(out)
    }

    fn clip(&self, like: Option<&Clip>) -> anyhow::Result<Clip> {
        let mut fields = Extra::new();
        for (_, name, value) in self.of_map(CLIP) {
            fields.insert(name.into(), parse(CLIP, name, value)?);
        }
        let scenes: Vec<Scene> = self.list(SCENES, &fields)?;
        let audio: Vec<Cue> = self.list(AUDIO, &fields)?;
        fields.insert(SCENES.into(), json!(scenes));
        fields.insert(AUDIO.into(), json!(audio));
        if let Some(like) = like {
            // The fields this version knows have an order of their own.
            order_like(&mut fields, &like.extra);
        }
        fields.entry("version").or_insert(json!(clip_model::VERSION));
        fields.entry("title").or_insert(json!("Untitled"));
        Clip::from_json(Value::Object(fields)).map_err(|e| anyhow::anyhow!("the live clip {e}"))
    }

    /// The things of one list. One that the order leaves out goes last, and an id in it with no
    /// thing is passed over.
    fn list<T: DeserializeOwned>(
        &self,
        map: &'static str,
        fields: &Extra,
    ) -> anyhow::Result<Vec<T>> {
        let mut found: BTreeMap<&str, &str> =
            self.of_map(map).map(|(_, id, value)| (id, value)).collect();
        let order = fields.get(map).and_then(Value::as_array).into_iter().flatten();
        let mut ids: Vec<&str> = Vec::new();
        ids.extend(order.filter_map(Value::as_str));
        let mut out = Vec::new();
        let mut take = |id: &str, value: &str| -> anyhow::Result<()> {
            let mut thing: Extra = parse(map, id, value)?;
            thing.insert("id".into(), json!(id));
            out.push(parse(map, id, &text_of(&thing))?);
            Ok(())
        };
        for id in ids {
            if let Some(value) = found.remove(id) {
                take(id, value)?;
            }
        }
        for (id, value) in found {
            take(id, value)?;
        }
        Ok(out)
    }

    fn of_map(&self, map: &'static str) -> impl Iterator<Item = (&'static str, &str, &str)> {
        let from = self.values.range((map, String::new())..);
        from.take_while(move |((m, _), _)| *m == map)
            .map(|((m, key), value)| (*m, key.as_str(), value.as_str()))
    }
}

/// Put the entries of `fields` that `like` has first, in its order.
fn order_like(fields: &mut Extra, like: &Extra) {
    let mut out = Extra::new();
    for name in like.keys() {
        if let Some(value) = fields.shift_remove(name) {
            out.insert(name.clone(), value);
        }
    }
    out.extend(std::mem::take(fields));
    *fields = out;
}

fn parse<T: DeserializeOwned>(map: &str, key: &str, value: &str) -> anyhow::Result<T> {
    serde_json::from_str(value)
        .map_err(|e| anyhow::anyhow!("the live clip has a `{map}/{key}` that is not valid: {e}"))
}

/// Say which version of a diagram in `media/` there is now. Only pages read this: it is in no file.
pub fn drawing(txn: &mut TransactionMut, name: &str, version: &str) {
    txn.get_or_insert_map("drawings").insert(txn, name, version);
}

/// Fill an empty document with a clip.
pub fn fill(txn: &mut TransactionMut, contents: &Contents) {
    for map in MAPS.into_iter().chain([FILES]) {
        txn.get_or_insert_map(map);
    }
    let snap = Snap::of(contents);
    for (key, value) in snap.values {
        set_value(txn, &key, Some(&value));
    }
    for (path, text) in &snap.files {
        set_file(txn, path, Some(text));
    }
}

/// The whole clip in the document. See [`Snap::contents`].
pub fn read(txn: &impl ReadTxn, like: Option<&Contents>) -> anyhow::Result<Contents> {
    Snap::read(txn).contents(like)
}

/// Bring what changed from `base` to `disk` into the document, and leave everything else as it is.
/// Where the document and the disk changed the same value, or the same lines of a text, the disk
/// wins. What the document removed stays removed.
pub fn merge(txn: &mut TransactionMut, base: &Contents, disk: &Contents) {
    let (was, now) = (Snap::of(base), Snap::of(disk));
    let ours = Snap::read(txn);
    for key in was.values.keys().chain(now.values.keys()).collect::<BTreeSet<_>>() {
        let removed = was.values.contains_key(key) && !ours.values.contains_key(key);
        // A field of the clip that is not there was never set, rather than removed.
        if was.values.get(key) != now.values.get(key) && (!removed || key.0 == CLIP) {
            set_value(txn, key, now.values.get(key).map(String::as_str));
        }
    }
    for path in was.files.keys().chain(now.files.keys()).collect::<BTreeSet<_>>() {
        let (was, now, ours) = (was.files.get(path), now.files.get(path), ours.files.get(path));
        if was == now || (was.is_some() && ours.is_none()) {
            continue;
        }
        let merged = match (was, now, ours) {
            (Some(was), Some(now), Some(ours)) => Some(text::merge(was, ours, now)),
            // One that is gone stays while it has words nobody has saved.
            (Some(was), None, Some(ours)) if was != ours => continue,
            _ => None,
        };
        set_file(txn, path, merged.as_ref().or(now).map(String::as_str));
    }
}

/// Write what `to` changes in `from`, which was read in this transaction.
pub fn change(txn: &mut TransactionMut, from: &Contents, to: &Contents) {
    apply(txn, &Snap::of(from), &Snap::of(to));
}

/// Make the document hold `to` and nothing else.
pub fn replace(txn: &mut TransactionMut, to: &Contents) {
    let from = Snap::read(txn);
    apply(txn, &from, &Snap::of(to));
}

fn apply(txn: &mut TransactionMut, from: &Snap, to: &Snap) {
    for key in from.values.keys().chain(to.values.keys()).collect::<BTreeSet<_>>() {
        if from.values.get(key) != to.values.get(key) {
            set_value(txn, key, to.values.get(key).map(String::as_str));
        }
    }
    for path in from.files.keys().chain(to.files.keys()).collect::<BTreeSet<_>>() {
        if from.files.get(path) != to.files.get(path) {
            set_file(txn, path, to.files.get(path).map(String::as_str));
        }
    }
}

pub(crate) fn set_value(txn: &mut TransactionMut, key: &(&'static str, String), to: Option<&str>) {
    let map = txn.get_or_insert_map(key.0);
    match to {
        Some(to) => {
            let same = matches!(map.get(txn, &key.1), Some(Out::Any(Any::String(s))) if *s == *to);
            if !same {
                map.insert(txn, key.1.as_str(), to);
            }
        }
        None => drop(map.remove(txn, &key.1)),
    }
}

fn file_ref(txn: &impl ReadTxn, path: &str) -> Option<TextRef> {
    match txn.get_map(FILES)?.get(txn, path)? {
        Out::YText(text) => Some(text),
        _ => None,
    }
}

/// Set a text, touching only what differs, or take it away.
pub fn set_file(txn: &mut TransactionMut, path: &str, to: Option<&str>) {
    match (file_ref(txn, path), to) {
        (Some(text), Some(to)) => text::set(&text, txn, to),
        (None, Some(to)) => {
            txn.get_or_insert_map(FILES).insert(txn, path, TextPrelim::new(to));
        }
        (Some(_), None) => drop(txn.get_or_insert_map(FILES).remove(txn, path)),
        (None, None) => {}
    }
}

/// The files a clip has beside `clip.json`, by path.
pub(crate) fn paths(contents: &Contents) -> BTreeSet<String> {
    let timelines = contents.timelines.keys().map(|scene| timeline_file(scene));
    let threads = contents.threads.keys().map(|id| comment_file(id));
    let suggestions = contents.suggestions.keys().map(|id| suggestion_file(id));
    let files = contents.files.keys().cloned();
    timelines.chain(files).chain(threads).chain(suggestions).collect()
}
