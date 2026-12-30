//! Claude's changes as suggestions: when a change waits for the person instead of being made, what
//! accepting one makes of the clip as it is by then, and what it shows on the canvas.
//!
//! A suggestion holds what differs in the live clip, thing by thing ([`Change`]). Each stands alone, and
//! accepting one is a three-way merge: what the person changed since stays, and where both changed the
//! same thing it cannot be accepted and says why.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};

use canvas_engine::tools::{Content, arg_opt_str, arg_str};
use canvas_engine::yrs::{Doc, Transact};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use canvas_talk::now_after;
use clip_model::{
    Caption, Change, Clip, EditMode, FileKind, SCRIPT, SUGGESTION_VERSION, Suggestion,
    captions_language, code_file, is_plain_id, millis, narrated, narration, read_captions,
    set_narration, write_captions,
};
use serde_json::{Map, Value, json};

use crate::bind::users;
use crate::code;
use crate::data::FOLDER;
use crate::history::CLAUDE;
use crate::live::{self, Contents, FILES, Snap};
use crate::module::{MotionModule, clip_path};
use crate::parts;
use crate::text;
use crate::tools::{blocking, err, path_schema};

/// The maps that a suggestion can change.
const CHANGED: [&str; 5] = [live::CLIP, live::SCENES, live::AUDIO, live::TIMELINES, live::TRACKS];

/// Every open suggestion at once, where a tool takes the id of one.
pub const ALL: &str = "all";

/// How a tool's change is to land, as its call says.
#[derive(Clone, Debug, Default)]
pub struct Landing {
    mode: Option<EditMode>,
    reason: String,
    batch: Option<String>,
    thread: Option<String>,
    /// The suggestion to change instead of making one.
    revise: Option<String>,
    /// The suggestion that the change became.
    made: Arc<Mutex<Option<String>>>,
    /// The file that the change writes over, which no suggestion can hold.
    over: Arc<Mutex<Option<String>>>,
}

tokio::task_local! {
    /// The landing of the call that runs. Every tool that changes a clip does so with
    /// [`MotionModule::edit`], which looks here, so no tool has to know of suggestions.
    static LANDING: Landing;
}

/// Give a tool that changes a clip the arguments that say how the change lands.
pub fn with_landing(mut spec: ToolSpec) -> ToolSpec {
    let fields = json!({
        "mode": { "enum": ["suggest", "direct"], "description": "Whether the person decides on the change first. Leave it out: it follows the clip, which is direct while you draft and suggests once the person has changed it. Give `direct` when the person asked for exactly this change." },
        "reason": { "type": "string", "description": "Why, in a short sentence, when it becomes a suggestion." },
        "batch": { "type": "string", "description": "The same short id on suggestions that belong together." },
        "thread": { "type": "string", "description": "The comment thread it answers. It then becomes a suggestion." },
        "suggestion": { "type": "string", "description": "The id of an open suggestion to change, instead of making another." }
    });
    if let Some(properties) = spec.input_schema["properties"].as_object_mut() {
        for (name, schema) in fields.as_object().into_iter().flatten() {
            properties.insert(name.clone(), schema.clone());
        }
    }
    spec
}

pub fn specs() -> Vec<ToolSpec> {
    vec![ToolSpec::new(
        "resolve_suggestion",
        "Take open suggestions into the clip, or take them away. Accept only when the person asks you to: they decide on the canvas. Take one away when it is no longer needed.",
        json!({
            "type": "object",
            "properties": {
                "path": path_schema(),
                "ids": { "type": "array", "items": { "type": "string" }, "minItems": 1 },
                "accept": { "type": "boolean" }
            },
            "required": ["path", "ids", "accept"]
        }),
    )]
}

impl Landing {
    fn of(args: &Value) -> Self {
        let text = |key: &str| arg_opt_str(args, key).map(|text| text.trim().to_string());
        Self {
            mode: match arg_opt_str(args, "mode") {
                Some("suggest") => Some(EditMode::Suggest),
                Some("direct") => Some(EditMode::Direct),
                _ => None,
            },
            reason: text("reason").unwrap_or_default(),
            batch: text("batch").filter(|batch| !batch.is_empty()),
            thread: text("thread"),
            revise: text("suggestion"),
            made: Arc::default(),
            over: Arc::default(),
        }
    }

    pub fn current() -> Self {
        LANDING.try_with(Clone::clone).unwrap_or_default()
    }

    /// Say that the change writes over a file that is not in the live clip, such as a diagram. It is
    /// refused where the person is to decide first, so write the file only once the change is made.
    pub fn writes_over(&self, file: String) {
        *self.over.lock().unwrap() = Some(file);
    }

    /// What a tool's change starts from: the clip, or the clip with the suggestion that it revises.
    pub fn start(&self, from: &Contents) -> Result<Contents, ToolError> {
        if let Some(thread) = &self.thread
            && !from.threads.contains_key(thread)
        {
            return err(format!("There is no comment thread `{thread}` here."));
        }
        match &self.revise {
            Some(id) if id == ALL => err("Name the one suggestion to change, not `all`."),
            Some(id) => with(from, id),
            None => Ok(from.clone()),
        }
    }

    /// Turn the change into a suggestion when it is to be one. Answers whether it did.
    pub fn land(
        &self,
        from: &Contents,
        to: &mut Contents,
        touched: bool,
    ) -> Result<bool, ToolError> {
        let changes = changes(&Snap::of(from), &Snap::of(to));
        let suggests = self.suggests(from, &changes, touched)?;
        if let Some(file) = &*self.over.lock().unwrap()
            && (suggests || (touched && self.mode.is_none() && from.clip.mode == EditMode::Auto))
        {
            return err(format!(
                "`{file}` cannot be written over as a suggestion. Give the new one a different `file` and the `element` that is to show it, or `mode` as `direct` when the person asked for exactly this."
            ));
        }
        if !suggests {
            return Ok(false);
        }
        if changes.is_empty() {
            return err("Nothing is different with this, so there is nothing to suggest.");
        }
        let was = self.revise.as_ref().and_then(|id| from.suggestions.get(id));
        let created_at = now_after(from.suggestions.values().map(|s| &*s.created_at).max());
        let fresh = || format!("s-{:x}", canvas_talk::millis(&created_at).unwrap_or_default());
        let id = self.revise.clone().unwrap_or_else(fresh);
        let given = |new: &Option<String>, was: Option<&Option<String>>| {
            new.clone().or_else(|| was.cloned().flatten())
        };
        let suggestion = Suggestion {
            version: SUGGESTION_VERSION,
            reason: match (&*self.reason, was) {
                ("", Some(was)) => was.reason.clone(),
                (reason, _) => reason.into(),
            },
            created_at,
            batch: given(&self.batch, was.map(|was| &was.batch)),
            thread: given(&self.thread, was.map(|was| &was.thread)),
            changes,
            extra: was.map(|was| was.extra.clone()).unwrap_or_default(),
        };
        *to = from.clone();
        to.suggestions.insert(id.clone(), suggestion);
        *self.made.lock().unwrap() = Some(id);
        Ok(true)
    }

    fn suggests(
        &self,
        from: &Contents,
        changes: &[Change],
        touched: bool,
    ) -> Result<bool, ToolError> {
        if self.revise.is_some() {
            return Ok(true);
        }
        Ok(match (&from.clip.mode, &self.mode) {
            (EditMode::Direct, mode) => *mode == Some(EditMode::Suggest),
            (EditMode::Auto, Some(EditMode::Direct)) => false,
            (EditMode::Auto, Some(_)) => true,
            (EditMode::Auto, None) => {
                if self.thread.is_some() {
                    !fills(from, changes)
                } else {
                    touched && !only_adds(from, changes)
                }
            }
            (_, Some(EditMode::Direct)) => {
                return err(
                    "The person set this clip to take every change of yours as a suggestion. Leave `mode` out.",
                );
            }
            _ => true,
        })
    }
}

/// Whether a change leaves all that is there as it is: it adds scenes or sounds, or writes a scene that
/// was only a card.
fn only_adds(from: &Contents, changes: &[Change]) -> bool {
    changes.iter().all(|change| {
        let scene = change.key.split('/').next().unwrap_or_default();
        let is_list =
            change.map == live::CLIP && [live::SCENES, live::AUDIO].contains(&&*change.key);
        match (&change.before, &change.after) {
            (Some(before), Some(after)) if is_list => {
                let (before, after) = (ids(before), ids(after));
                after.iter().filter(|id| before.contains(id)).eq(before.iter())
            }
            (None, _) if [live::TIMELINES, live::TRACKS].contains(&&*change.map) => {
                !from.files.contains_key(&code_file(scene))
            }
            (before, _) => before.is_none(),
        }
    })
}

/// Whether a change only draws where nothing is drawn yet: all of an empty clip, or scenes that are cards.
/// There is nothing for the person to compare that with, so it needs no yes, also when a comment asked.
fn fills(from: &Contents, changes: &[Change]) -> bool {
    let card = |scene: &str| {
        from.clip.scenes.iter().any(|s| s.id == scene)
            && !from.files.contains_key(&code_file(scene))
    };
    // A shared drawing is for scenes that are still to draw, or cannot be drawn without it. In a clip that is
    // all there it is a change.
    let to_draw = from.clip.scenes.iter().any(|s| card(&s.id));
    let awaited = |key: &str| {
        let Some(part) = key.strip_prefix("parts/").and_then(|name| name.strip_suffix(".tsx"))
        else {
            return false;
        };
        let names = [format!("../parts/{part}'"), format!("../parts/{part}\"")];
        to_draw || from.files.values().any(|code| names.iter().any(|name| code.contains(name)))
    };
    let of_a_card = |change: &Change| {
        let key = change.key.as_str();
        match &*change.map {
            live::TIMELINES | live::TRACKS => card(key.split('/').next().unwrap_or_default()),
            FILES => {
                let scene = key.strip_prefix("scenes/").and_then(|name| name.strip_suffix(".tsx"));
                scene.is_some_and(card) || awaited(key)
            }
            _ => false,
        }
    };
    only_adds(from, changes)
        && (from.clip.scenes.is_empty() || (!changes.is_empty() && changes.iter().all(of_a_card)))
}

fn ids(order: &Value) -> Vec<&str> {
    order.as_array().into_iter().flatten().filter_map(Value::as_str).collect()
}

fn parsed(text: Option<&String>) -> Option<Value> {
    text.map(|text| serde_json::from_str(text).unwrap_or_else(|_| json!(text)))
}

/// What differs between two states of a clip, as a suggestion has it.
fn changes(from: &Snap, to: &Snap) -> Vec<Change> {
    let keys: BTreeSet<_> = from.values.keys().chain(to.values.keys()).collect();
    let values = keys.into_iter().filter(|key| CHANGED.contains(&key.0)).filter_map(|key| {
        let (before, after) = (parsed(from.values.get(key)), parsed(to.values.get(key)));
        (before != after).then(|| Change { map: key.0.into(), key: key.1.clone(), before, after })
    });
    let paths: BTreeSet<_> = from.files.keys().chain(to.files.keys()).collect();
    let files = paths.into_iter().filter_map(|path| {
        let (before, after) = (from.files.get(path), to.files.get(path));
        (before != after).then(|| Change {
            map: FILES.into(),
            key: path.clone(),
            before: before.map(|text| json!(text)),
            after: after.map(|text| json!(text)),
        })
    });
    values.chain(files).collect()
}

/// Make the changes of a suggestion in `snap`. Nothing is changed when one of them cannot be made, and
/// the error says which, as the end of a sentence.
fn apply(snap: &mut Snap, clip: &Clip, suggestion: &Suggestion) -> Result<(), String> {
    let mut out = snap.clone();
    for change in &suggestion.changes {
        let Change { map, key, before, after } = change;
        let since = || format!("{} changed since", what(clip, change));
        if map == FILES {
            let (was, to) =
                [before, after].map(|side| side.as_ref().and_then(Value::as_str)).into();
            let now = snap.files.get(key).map(|s| &**s);
            let merged = match (was, to, now) {
                _ if now == to => continue,
                _ if now == was => to.map(String::from),
                _ if key == SCRIPT => {
                    let script = merge_script(&out, [was, to, now].map(Option::unwrap_or_default));
                    Some(script.ok_or_else(since)?).filter(|script| !script.is_empty())
                }
                _ if captions_language(key).is_some() => {
                    let words = [was, to, now].map(|side| side.map_or(Some(vec![]), cues));
                    let [Some(was), Some(to), Some(now)] = words else { return Err(since()) };
                    let is_there = |id: &str| out.values.contains_key(&(live::SCENES, id.into()));
                    if to.iter().any(|it| !was.contains(it) && !is_there(&it.scene)) {
                        return Err("its scene is not in the clip any more".into());
                    }
                    let merged = merge_captions(&was, &to, now).ok_or_else(since)?;
                    Some(write_captions(&merged, clip))
                }
                (Some(was), Some(to), Some(now)) => {
                    Some(text::merge_both(was, now, to).ok_or_else(since)?)
                }
                _ => return Err(since()),
            };
            match merged {
                Some(merged) => drop(out.files.insert(key.clone(), merged)),
                None => drop(out.files.remove(key)),
            }
            continue;
        }
        // Anyone can write the file, and only these are a clip's own.
        let Some(map) = CHANGED.into_iter().find(|name| name == map) else {
            return Err("it changes something that a suggestion cannot".into());
        };
        let at = (map, key.clone());
        let now = parsed(snap.values.get(&at));
        let is_list = map == live::CLIP && [live::SCENES, live::AUDIO].contains(&&**key);
        let merged = match is_list {
            true => merge_order(before.as_ref(), after.as_ref(), now.as_ref()),
            false => merge(before.as_ref(), after.as_ref(), now.as_ref()),
        };
        match merged.ok_or_else(since)? {
            Some(value) => drop(out.values.insert(at, value.to_string())),
            None => drop(out.values.remove(&at)),
        }
    }
    for Change { map, key, before, after } in &suggestion.changes {
        // The sounds that it had go with it or move, so one that is left came since.
        let sounds = |cue: &String| parsed(Some(cue)).is_some_and(|cue| cue["scene"] == **key);
        let mut cues = out.values.iter().filter(|((map, _), _)| *map == live::AUDIO);
        if map == live::SCENES && after.is_none() && cues.any(|(_, cue)| sounds(cue)) {
            return Err(format!("{} was given a sound since", name_of(clip, key)));
        }
        let scene = match &**map {
            live::AUDIO => after.as_ref().and_then(|cue| cue["scene"].as_str()),
            live::TIMELINES | live::TRACKS => key.split('/').next(),
            FILES if before.is_none() => match clip_model::file_kind(key) {
                Some(FileKind::Code(scene)) => Some(scene),
                _ => None,
            },
            _ => None,
        };
        let is_there = |id: &str| out.values.contains_key(&(live::SCENES, id.to_string()));
        // What belongs to no scene would be dropped without a word.
        if after.is_some() && scene.is_some_and(|scene| !is_there(scene)) {
            return Err("its scene is not in the clip any more".into());
        }
    }
    *snap = out;
    Ok(())
}

/// The script with a change made in it, scene by scene, or nothing when the words of one changed since or
/// it is gone.
fn merge_script(snap: &Snap, [was, to, now]: [&str; 3]) -> Option<String> {
    let list = parsed(snap.values.get(&(live::CLIP, live::SCENES.to_string())));
    let mut order = list.as_ref().map(ids).unwrap_or_default();
    let all = snap.values.keys().filter(|(map, _)| *map == live::SCENES).map(|(_, id)| &**id);
    for id in all {
        if !order.contains(&id) {
            order.push(id);
        }
    }
    let all: BTreeSet<_> = narrated(was).into_iter().chain(narrated(to)).collect();
    // The scenes with other words, by their new ones.
    let mut other = Vec::new();
    for id in &all {
        let [before, after, there] = [was, to, now].map(|script| narration(script, id));
        if after == before || after == there {
            continue;
        }
        if there != before || (after.is_some() && !order.contains(id)) {
            return None;
        }
        other.push((*id, after.unwrap_or_default()));
    }
    let said = |script: String, id: &&str| {
        set_narration(&script, id, &narration(to, id).unwrap_or_default(), &order)
    };
    if all.iter().fold(was.to_string(), said).trim() != to.trim() {
        // More than what is said in scenes is different, such as the title.
        return text::merge_both(was, now, to);
    }
    let say =
        |script: String, (id, words): &(&str, String)| set_narration(&script, id, words, &order);
    Some(other.iter().fold(now.to_string(), say))
}

fn cues(text: &str) -> Option<Vec<Caption>> {
    read_captions(text).ok()
}

/// The captions with a change made in them, or nothing when the same ones changed since or others came at
/// the same time.
fn merge_captions(was: &[Caption], to: &[Caption], now: Vec<Caption>) -> Option<Vec<Caption>> {
    // That somebody has looked at one is no other caption.
    let same = |a: &Caption, b: &Caption| {
        (&a.scene, millis(a.at), millis(a.until), &a.text)
            == (&b.scene, millis(b.at), millis(b.until), &b.text)
    };
    let has = |all: &[Caption], it: &Caption| all.iter().any(|other| same(other, it));
    let goes = |it: &&Caption| !has(to, it);
    let comes: Vec<_> = to.iter().filter(|it| !has(was, it) && !has(&now, it)).collect();
    let since: Vec<_> = now.iter().filter(|it| !has(was, it)).collect();
    // One that it changes or takes away is not there any more. Only when both did the same is that right.
    let meets = |a: &Caption, b: &Caption| a.scene == b.scene && a.at < b.until && b.at < a.until;
    let changed = was.iter().filter(goes).filter(|it| !has(&now, it)).any(|gone| {
        // What it became has its time or its words.
        let is_it =
            |it: &Caption| meets(it, gone) || (it.scene == gone.scene && it.text == gone.text);
        comes.iter().any(|it| is_it(it)) || since.iter().any(|it| is_it(it) && !has(to, it))
    });
    let gone_since = || was.iter().filter(|it| has(to, it) && !has(&now, it));
    let full = comes
        .iter()
        .any(|new| since.iter().any(|it| meets(new, it)) || gone_since().any(|it| meets(new, it)));
    if changed || full {
        return None;
    }
    let comes: Vec<_> = comes.into_iter().cloned().collect();
    let mut out = now;
    out.retain(|it| !has(was, it) || has(to, it));
    out.extend(comes);
    Some(out)
}

/// A value with a change made in it, field by field, or nothing when someone changed the same since.
fn merge(
    before: Option<&Value>,
    after: Option<&Value>,
    now: Option<&Value>,
) -> Option<Option<Value>> {
    if now == before || now == after {
        return Some(after.cloned());
    }
    let (Some(Value::Object(before)), Some(Value::Object(after)), Some(Value::Object(now))) =
        (before, after, now)
    else {
        return None;
    };
    let mut out: Map<String, Value> = now.clone();
    for field in before.keys().chain(after.keys()).collect::<BTreeSet<_>>() {
        let (was, to) = (before.get(field), after.get(field));
        if was == to {
            continue;
        }
        match merge(was, to, now.get(field))? {
            Some(value) => drop(out.insert(field.clone(), value)),
            None => drop(out.shift_remove(field)),
        }
    }
    Some(Some(Value::Object(out)))
}

/// The same for the order of scenes or sounds: what was added goes in after what it followed, and an
/// order that both changed is nobody's.
fn merge_order(
    before: Option<&Value>,
    after: Option<&Value>,
    now: Option<&Value>,
) -> Option<Option<Value>> {
    if now == before || now == after {
        return Some(after.cloned());
    }
    let list = |value: Option<&Value>| -> Vec<String> {
        value.map(ids).unwrap_or_default().into_iter().map(String::from).collect()
    };
    let (before, after, now) = (list(before), list(after), list(now));
    let stays = before.iter().filter(|id| after.contains(id));
    if !after.iter().filter(|id| before.contains(id)).eq(stays) {
        return None;
    }
    let mut out: Vec<String> = now;
    out.retain(|id| after.contains(id) || !before.contains(id));
    for (at, id) in after.iter().enumerate().filter(|(_, id)| !before.contains(id)) {
        let follows = after[..at].iter().rev().find_map(|id| out.iter().position(|o| o == id));
        if !out.contains(id) {
            out.insert(follows.map_or(0, |at| at + 1), id.clone());
        }
    }
    Some(Some(json!(out)))
}

fn name_of(clip: &Clip, scene: &str) -> String {
    match clip.scene(scene) {
        Some(scene) => format!("“{}”", canvas_talk::plain(&scene.name)),
        None => "a scene that is gone".into(),
    }
}

/// What a change is about, to start a sentence with.
fn what(clip: &Clip, change: &Change) -> String {
    let (id, rest) = change.key.split_once('/').unwrap_or((&change.key, ""));
    let name = |id: &str| name_of(clip, id);
    match &*change.map {
        live::CLIP if change.key == live::SCENES => "the order of the scenes".into(),
        live::CLIP if change.key == live::AUDIO => "the list of sounds".into(),
        live::CLIP => format!("the clip's {}", canvas_talk::plain(&change.key)),
        live::SCENES => format!("the card of {}", name(id)),
        live::AUDIO => "that sound".into(),
        live::TIMELINES | live::TRACKS => format!("the timing in {}", name(id)),
        _ => match rest.strip_suffix(".tsx") {
            Some(scene) if id == "scenes" => format!("the same part of {}", name(scene)),
            _ => format!("`{}`", canvas_talk::plain(&change.key)),
        },
    }
}

/// What came of a try to take suggestions into a clip.
struct Taken {
    contents: Contents,
    /// Those that could not be, with why, as sentences.
    left: BTreeMap<String, String>,
}

/// The clip with these suggestions in it, one after another, and those that go in still open. One can need
/// what a later one brings, such as a scene the drawing that it shows, so those left over are tried again.
fn take(contents: &Contents, ids: &[String]) -> Result<Taken, ToolError> {
    let mut out = pass(contents, contents.clone(), ids);
    loop {
        let again: Vec<String> =
            ids.iter().filter(|id| out.left.contains_key(*id)).cloned().collect();
        let next = pass(contents, out.contents, &again);
        let done = next.left.len() == again.len();
        out = next;
        if done {
            return Ok(out);
        }
    }
}

fn pass(contents: &Contents, mut taken: Contents, ids: &[String]) -> Taken {
    let mut left = BTreeMap::new();
    for id in ids {
        let Some(suggestion) = contents.suggestions.get(id) else {
            left.insert(id.clone(), "This suggestion is not open any more.".to_string());
            continue;
        };
        let mut snap = Snap::of(&taken);
        let made = apply(&mut snap, &contents.clip, suggestion)
            .and_then(|()| snap.contents(Some(&taken)).map_err(|e| e.to_string()));
        let made = made.and_then(|made| match broken(&taken, &made) {
            Some(why) => Err(why),
            None => Ok(made),
        });
        match made {
            Ok(made) => taken = made,
            Err(why) => {
                left.insert(id.clone(), format!("It no longer fits, because {why}."));
            }
        }
    }
    Taken { contents: taken, left }
}

/// What a merge broke, as the end of a sentence. Two changes that touch no common line can still not
/// go together.
fn broken(from: &Contents, to: &Contents) -> Option<String> {
    let before = from.clip.problems();
    if to.clip.problems().iter().any(|problem| !before.contains(problem)) {
        return Some("the clip would not be right with it".into());
    }
    let part = to.files.iter().find_map(|(file, now)| {
        let Some(FileKind::Part(part)) = clip_model::file_kind(file) else { return None };
        let was = from.files.get(file);
        let breaks = Some(now) != was
            && parts::module(part, now).is_err()
            && was.is_none_or(|was| parts::module(part, was).is_ok());
        breaks.then(|| format!("the shared drawing “{part}” would not draw with it"))
    });
    // A scene that asks for a drawing which is not there, as when only that one was suggested before.
    let missing = |contents: &Contents, scene: &str| -> Vec<String> {
        let parts = contents.files.get(&code_file(scene)).map(|code| parts::parts_of(code));
        let gone = |part: &String| !contents.files.contains_key(&clip_model::part_file(part));
        parts.into_iter().flatten().filter(gone).collect()
    };
    let part = part.or_else(|| {
        to.clip.scenes.iter().find_map(|scene| {
            let gone = missing(to, &scene.id);
            let part = gone.iter().find(|part| !missing(from, &scene.id).contains(part))?;
            let name = canvas_talk::plain(&scene.name);
            Some(format!("“{name}” shows the drawing “{part}”, which is not in the clip yet"))
        })
    });
    if part.is_some() {
        return part;
    }
    to.clip.scenes.iter().find_map(|scene| {
        let file = code_file(&scene.id);
        let (was, now) = (from.files.get(&file), to.files.get(&file)?);
        let breaks = Some(now) != was
            && code::problem(&scene.id, now).is_some()
            && was.is_none_or(|was| code::problem(&scene.id, was).is_none());
        breaks.then(|| format!("“{}” would not draw with it", canvas_talk::plain(&scene.name)))
    })
}

/// The ids of the open suggestions, oldest first.
fn open(contents: &Contents) -> Vec<String> {
    let mut all: Vec<_> = contents.suggestions.iter().collect();
    all.sort_by_key(|(id, s)| (canvas_talk::millis(&s.created_at), (*id).clone()));
    all.into_iter().map(|(id, _)| id.clone()).collect()
}

/// The clip as one suggestion makes it, or [`ALL`] of them that fit.
pub fn with(contents: &Contents, id: &str) -> Result<Contents, ToolError> {
    if id == ALL {
        return Ok(take(contents, &open(contents))?.contents);
    }
    if !contents.suggestions.contains_key(id) {
        return err(format!("There is no open suggestion `{id}`. outline lists them."));
    }
    let taken = take(contents, &[id.to_string()])?;
    match taken.left.into_values().next() {
        Some(why) => err(why),
        None => Ok(taken.contents),
    }
}

/// The open suggestions for the outline.
pub fn outline(contents: &Contents) -> Vec<Value> {
    let describe = |id: String| {
        let suggestion = &contents.suggestions[&id];
        let mut out = json!({ "id": id, "reason": suggestion.reason, "scenes": scenes(contents, suggestion) });
        for (key, value) in [("batch", &suggestion.batch), ("thread", &suggestion.thread)] {
            if let Some(value) = value {
                out[key] = json!(value);
            }
        }
        if let Err(why) = with(contents, &id) {
            out["problem"] = json!(why.0);
        }
        out
    };
    open(contents).into_iter().map(describe).collect()
}

/// The scenes that a suggestion changes, also by the rows that they show.
fn scenes(contents: &Contents, suggestion: &Suggestion) -> BTreeSet<String> {
    let of = |change| {
        let Change { map, key, before, after }: &Change = change;
        if map == FILES && captions_language(key).is_some() {
            let side = |side: &Option<Value>| {
                side.as_ref().and_then(Value::as_str).and_then(cues).unwrap_or_default()
            };
            let (was, to) = (side(before), side(after));
            let other = was.iter().filter(|it| !to.contains(it));
            let other = other.chain(to.iter().filter(|it| !was.contains(it)));
            return other.map(|it| it.scene.clone()).collect();
        }
        if map == FILES && key == SCRIPT {
            let side = |side: &Option<Value>| {
                side.as_ref().and_then(Value::as_str).unwrap_or_default().to_owned()
            };
            let (was, to) = (side(before), side(after));
            let ids = contents.clip.scenes.iter().map(|scene| scene.id.clone());
            return ids.filter(|id| narration(&was, id) != narration(&to, id)).collect();
        }
        let scene = match &**map {
            live::SCENES => Some(&**key),
            live::TIMELINES | live::TRACKS => key.split('/').next(),
            FILES => match (clip_model::file_kind(key), key.strip_prefix(FOLDER)) {
                (Some(FileKind::Code(scene)), _) => Some(scene),
                (Some(FileKind::Part(part)), _) => return parts::users(contents, part),
                (_, Some(rows)) => return users(contents, rows),
                _ => None,
            },
            _ => None,
        };
        scene.map(String::from).into_iter().collect()
    };
    suggestion.changes.iter().flat_map(of).collect()
}

/// What the page needs to show the open suggestions: what each makes of the clip as it is now, and all of
/// them together.
pub fn shown(contents: &Contents) -> Value {
    let from = Snap::of(contents);
    let set = |to: &Contents| -> Vec<Value> {
        let to = Snap::of(to);
        let keys: BTreeSet<_> = from.values.keys().chain(to.values.keys()).collect();
        let values = keys.into_iter().filter(|key| from.values.get(key) != to.values.get(key));
        let values = values.map(|key| json!([key.0, key.1, to.values.get(key)]));
        let paths: BTreeSet<_> = from.files.keys().chain(to.files.keys()).collect();
        let files = paths.into_iter().filter(|path| from.files.get(*path) != to.files.get(*path));
        values.chain(files.map(|path| json!([FILES, path, to.files.get(path)]))).collect()
    };
    let ids = open(contents);
    let one = |id: &String| {
        let suggestion = &contents.suggestions[id];
        let mut out = json!({ "scenes": scenes(contents, suggestion) });
        match with(contents, id) {
            Err(why) => out["problem"] = json!(why.0),
            Ok(to) => {
                out["set"] = json!(set(&to));
                out["words"] = json!(words(contents, &to));
                out["ids"] = json!(renamed(contents, &to));
            }
        }
        (id.clone(), out)
    };
    let each: Map<String, Value> = ids.iter().map(one).collect();
    let all = with(contents, ALL).map(|to| set(&to)).unwrap_or_default();
    json!({ "order": ids, "each": each, "all": all })
}

/// By scene, the elements that have another id with a suggestion, such as one that is given an id of its
/// own so that it can be timed: the new id by the one in the clip as it is.
fn renamed(from: &Contents, to: &Contents) -> BTreeMap<String, BTreeMap<String, String>> {
    let of = |scene: &clip_model::Scene| {
        let file = code_file(&scene.id);
        let (was, now) = (from.files.get(&file)?, to.files.get(&file)?);
        let mut ids = if was == now { BTreeMap::new() } else { code::follow(&scene.id, was, now) };
        ids.retain(|was, now| was != now);
        (!ids.is_empty()).then(|| (scene.id.clone(), ids))
    };
    to.clip.scenes.iter().filter_map(of).collect()
}

/// The elements whose words differ: each with its scene, its id in the clip as it is, and both texts.
fn words(from: &Contents, to: &Contents) -> Vec<Value> {
    let mut out = Vec::new();
    for scene in &to.clip.scenes {
        let file = code_file(&scene.id);
        let (Some(was), Some(now)) = (from.files.get(&file), to.files.get(&file)) else { continue };
        if was == now {
            continue;
        }
        let ids = code::follow(&scene.id, was, now);
        let (Ok(before), Ok(after)) =
            (code::outline(&scene.id, was), code::outline(&scene.id, now))
        else {
            continue;
        };
        for element in &before {
            let same = ids.get(&element.id);
            let Some(new) = after.iter().find(|e| Some(&e.id) == same) else { continue };
            if !element.texts.is_empty() && element.texts != new.texts {
                out.push(json!({ "scene": scene.id, "element": element.id,
                    "from": element.texts.join(" "), "to": new.texts.join(" ") }));
            }
        }
    }
    out
}

/// Take suggestions into the live clip or away from it, in one step of `origin`. Answers with those that
/// went and why the others did not.
pub fn resolve(doc: &Doc, origin: &str, ids: &[String], accept: bool) -> Result<Value, ToolError> {
    let mut txn = doc.transact_mut_with(origin);
    let from = live::read(&txn, None)?;
    let Taken { contents: mut to, mut left } = match accept {
        true => take(&from, ids)?,
        false => Taken { contents: from.clone(), left: BTreeMap::new() },
    };
    let mut done = Vec::new();
    for id in ids.iter().filter(|id| !left.contains_key(*id)).collect::<Vec<_>>() {
        match to.suggestions.remove(id) {
            Some(_) => done.push(id),
            None => {
                left.insert(id.clone(), "This suggestion is not open any more.".into());
            }
        }
    }
    live::change(&mut txn, &from, &to);
    Ok(json!({ "done": done, "left": left }))
}

impl MotionModule {
    /// Run a tool's work with the landing that its arguments ask for, and say in the answer when the
    /// change became a suggestion.
    pub(crate) async fn landing(
        &self,
        args: &Value,
        work: impl Future<Output = Result<ToolOutput, ToolError>>,
    ) -> Result<ToolOutput, ToolError> {
        let landing = Landing::of(args);
        if let Some(id) = landing.batch.as_ref().filter(|id| !is_plain_id(id)) {
            return err(format!(
                "`batch` must be lowercase letters, digits and hyphens, not `{id}`."
            ));
        }
        let made = landing.made.clone();
        let mut out = LANDING.scope(landing, work).await?;
        let id = made.lock().unwrap().take();
        if let Some(id) = id
            && let Some(answer) = out.structured.as_mut().and_then(Value::as_object_mut)
        {
            answer.insert("suggestion".into(), json!(id));
            out.content.push(Content::Text(format!(
                "This is the suggestion `{id}` now. The clip is as it was until the person accepts it."
            )));
        }
        Ok(out)
    }

    pub(crate) async fn resolve_suggestion(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let live = self.open(engine, &clip_path(arg_str(args, "path")?)?).await?;
        let ids = args["ids"].as_array().into_iter().flatten().filter_map(Value::as_str);
        let ids: Vec<String> = ids.map(String::from).collect();
        let (doc, accept) = (live.doc().clone(), args["accept"] == true);
        let done = blocking(move || resolve(&doc, CLAUDE, &ids, accept)).await??;
        Ok(ToolOutput::json(done))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cue(at: f64, text: &str) -> Caption {
        let extra = clip_model::Extra::new();
        Caption { scene: "a".into(), at, until: at + 1.0, text: text.into(), check: false, extra }
    }

    #[test]
    fn captions_that_both_changed_are_nobodys() {
        let was = [cue(0.0, "One"), cue(2.0, "Two")];
        let moved = [cue(5.0, "One"), cue(2.0, "Two")];
        let gone = [cue(2.0, "Two")];
        let mended = vec![cue(0.0, "One!"), cue(2.0, "Two")];
        assert_eq!(merge_captions(&was, &moved, mended.clone()), None);
        assert_eq!(merge_captions(&was, &gone, mended.clone()), None);
        assert_eq!(merge_captions(&was, &mended, mended.clone()), Some(mended));
        assert_eq!(merge_captions(&was, &gone, gone.to_vec()), Some(gone.to_vec()));
        // One that both mended alike does not stand in the way of the other.
        let both = [cue(0.0, "One!"), cue(2.0, "Two!")];
        assert_eq!(
            merge_captions(&was, &both, vec![cue(0.0, "One!"), cue(2.0, "Two")]).unwrap(),
            both
        );
        // Another one that changed does not matter, and neither does that somebody looked at it.
        let mut now = was.to_vec();
        now[0].check = true;
        now[1].text = "Two!".into();
        let out = merge_captions(&was, &moved, now).unwrap();
        assert_eq!(out, [cue(2.0, "Two!"), cue(5.0, "One")]);
    }
}
