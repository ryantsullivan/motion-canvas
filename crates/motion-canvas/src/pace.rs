//! Words that are gone before anyone has read them, for the `check` tool and the marks on the page.

use canvas_tsx::Element;
use clip_model::{Scene, code_file};
use serde_json::Value;

use crate::code;
use crate::live::Contents;
use crate::timeline::TRACKS;

/// Seconds that a word takes to read on a frame that also has other things to look at, and the seconds
/// that finding it takes.
const WORD: f64 = 0.3;
const FIND: f64 = 0.4;

/// Words that are there for less time than they take to read.
#[derive(Clone, Debug, PartialEq)]
pub struct Brief {
    pub scene: String,
    pub element: String,
    /// When they have arrived, in seconds from the start of the scene.
    pub at: f64,
    pub message: String,
}

/// Words of a scene that are read together.
pub(crate) struct Reading {
    element: String,
    pub text: String,
    /// From when until when they can be read, in seconds from the start of the scene.
    pub from: f64,
    to: f64,
    /// How many seconds that takes.
    pub takes: f64,
}

pub(crate) fn count(text: &str) -> usize {
    text.split_whitespace().filter(|word| word.contains(char::is_alphanumeric)).count()
}

/// How long some words take to read once they are found.
pub(crate) fn reading(words: usize) -> f64 {
    WORD * words as f64
}

/// The words of a clip's scenes that show too briefly to be read.
pub fn brief(contents: &Contents) -> Vec<Brief> {
    let mut out = Vec::new();
    for scene in contents.clip.scenes.iter().filter(|scene| !scene.hidden) {
        for Reading { element, text, from, to, takes } in readings(contents, scene) {
            let there = to - from;
            if there + 0.05 >= takes {
                continue;
            }
            out.push(Brief {
                scene: scene.id.clone(),
                element,
                at: from,
                message: format!(
                    "In the scene `{}`, “{}” can be read for {:.1} s and takes about {takes:.1} s. Bring it in sooner, keep it longer or say it in fewer words.",
                    scene.id,
                    short(&text),
                    f64::max(0.0, there),
                ),
            });
        }
    }
    out
}

/// What there is to read in a scene, in the order of its code.
pub(crate) fn readings(contents: &Contents, scene: &Scene) -> Vec<Reading> {
    let mut out = Vec::new();
    let source = contents.files.get(&code_file(&scene.id));
    let elements = source.and_then(|source| code::outline(&scene.id, source).ok());
    let elements = elements.unwrap_or_default();
    let tracks = contents.timelines.get(&scene.id).and_then(|timeline| timeline.get(TRACKS));
    for element in &elements {
        // A line of a paragraph is read with the rest of it, unless it comes at a time of its own.
        if within(element, &elements, tracks).is_some() {
            continue;
        }
        // It shows only while everything around it does.
        let (mut from, mut to) = (0.0, scene.seconds);
        let mut at = Some(element);
        while let Some(here) = at {
            if let Some(track) = tracks.and_then(|tracks| tracks.get(&here.id)) {
                let (enters, leaves) = shows(track, scene.seconds);
                (from, to) = (f64::max(from, enters), f64::min(to, leaves));
            }
            at = here.parent.as_ref().and_then(|id| elements.iter().find(|e| e.id == *id));
        }
        let lines = elements.iter().filter(|line| {
            line.id == element.id
                || within(line, &elements, tracks).is_some_and(|whole| whole.id == element.id)
        });
        let text: Vec<_> = lines.flat_map(|line| &line.texts).map(String::as_str).collect();
        let text = text.join(" ");
        let words = count(&text);
        if words > 0 {
            let takes = FIND + reading(words);
            out.push(Reading { element: element.id.clone(), text, from, to, takes });
        }
    }
    out
}

/// The text that a line of it shows with.
fn within<'a>(line: &Element, all: &'a [Element], tracks: Option<&Value>) -> Option<&'a Element> {
    let timed = |id: &str| tracks.and_then(|tracks| tracks.get(id)).is_some();
    let around = |of: &Element| {
        let own = of.name == "tspan" && !timed(&of.id);
        own.then(|| all.iter().find(|it| Some(&it.id) == of.parent.as_ref())).flatten()
    };
    let mut whole = around(line)?;
    while let Some(further) = around(whole) {
        whole = further;
    }
    Some(whole)
}

/// From when an element can be read, which is halfway into its entrance, until it starts to leave.
fn shows(track: &Value, seconds: f64) -> (f64, f64) {
    let time = |of: &Value, name: &str| of[name].as_f64().unwrap_or(0.0);
    let enter = &track["enter"];
    let from = if enter.is_object() { time(enter, "at") + time(enter, "dur") / 2.0 } else { 0.0 };
    let exit = &track["exit"];
    (from, if exit.is_object() { time(exit, "at") } else { seconds })
}

fn short(text: &str) -> String {
    match text.char_indices().nth(60) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.into(),
    }
}
