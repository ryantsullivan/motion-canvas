//! When a scene has nothing on it yet, and when it stands still for longer than its words take to read. A
//! scene is drawn small and a few times a second for it, so what its code moves counts as well as its timeline.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use canvas_motion::{Frames, RenderError, Renderer};
use clip_model::Scene;
use sha2::{Digest, Sha256};

use crate::begins::Begins;
use crate::check::Finding;
use crate::film::Shot;
use crate::{footage, legible, pace};

/// How often a scene is looked at, in frames a second: less when that would take too long, as with hundreds of
/// things on it.
const LOOKS: u32 = 5;
const FEWER: u32 = 2;
const TOO_LONG: Duration = Duration::from_secs(8);
/// How many frames it is looked at in all, at most.
const MOST: f64 = 150.0;
/// The long side of what is looked at, in pixels.
const SIDE: f32 = 320.0;
/// How much a part of a color has to change, of 255, and in one of how many pixels, for something to have moved.
const CHANGE: u8 = 8;
const SHARE: usize = 10_000;
/// How long a scene may stand still once it is read, and at the end of the clip.
const REST: f64 = 1.25;
const LAST_REST: f64 = 2.0;
/// How long a scene after the first may be empty as it begins.
const BLANK: f64 = 0.4;
/// The most that reading what is not in the scene's own words, such as the labels of a chart, takes.
const LABELS: f64 = 3.0;

/// What was seen of a scene, in seconds from its start.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Watched {
    /// Whether nothing is ever there.
    nothing: bool,
    /// When something is there.
    begins: f64,
    /// Until when it is empty for sure, as something comes between two looks.
    empty: f64,
    /// From when until when nothing changes, for sure.
    still: Vec<(f64, f64)>,
}

/// What was seen of scenes, by what they were drawn from.
pub(crate) type Known = Mutex<HashMap<[u8; 32], Watched>>;
const KEPT: usize = 200;

pub(crate) fn findings(
    shot: &Shot,
    scene: &Scene,
    renderer: &Renderer,
    (words, known): (&legible::Known, &Known),
) -> Vec<Finding> {
    // A video moves by itself.
    if footage::has_film(&shot.contents, &scene.id) {
        return Vec::new();
    }
    let Some(watched) = watch(shot, scene, renderer, known) else { return Vec::new() };
    let about = |at: f64, until: f64, message: String| Finding {
        kind: "still",
        scene: scene.id.clone(),
        at: Some(at),
        until: Some(until),
        begins: at,
        message,
        ..Finding::default()
    };
    let (seconds, begins) = (scene.seconds, watched.begins);
    if watched.nothing {
        return vec![about(0.0, seconds, format!("“{}” has nothing on it.", scene.name))];
    }
    let mut out = Vec::new();
    let mut playing = shot.contents.clip.scenes.iter().filter(|scene| !scene.hidden);
    let first = playing.next().is_some_and(|one| one.id == scene.id);
    let last = playing.next_back().map_or(first, |one| one.id == scene.id);
    // While it takes over, the scene before is still in sight and something moves.
    let taking = if first { 0.0 } else { Begins::of(scene).map_or(0.0, |it| it.seconds) };
    if first && begins > 0.0 {
        let message = format!(
            "The clip begins with an empty frame, and “{}” has nothing on it for {begins:.1} s. Have something there from the start: it is the picture that people see before they play it.",
            scene.name
        );
        out.push(about(0.0, begins, message));
    } else if watched.empty >= taking + BLANK {
        let message = format!(
            "“{}” has nothing on it for its first {begins:.1} s. Bring something in sooner, or carry it over from the scene before.",
            scene.name
        );
        out.push(about(0.0, begins, message));
    }
    let mut readings = pace::readings(&shot.contents, scene);
    readings.sort_by(|a, b| a.from.total_cmp(&b.from));
    let own: usize = readings.iter().map(|one| pace::count(&one.text)).sum();
    let rest = if last { LAST_REST } else { REST };
    for (from, to) in watched.still {
        let from = from.max(taking);
        // One text is read after another, each once it is there.
        let there = readings.iter().filter(|one| one.from <= from + 0.5);
        let mut read = there.fold(0.0, |read: f64, one| read.max(one.from) + one.takes);
        if to - from.max(read) <= rest {
            continue;
        }
        let labels = legible::count(shot, scene, renderer, words).saturating_sub(own);
        read = read.max(from) + pace::reading(labels).min(LABELS);
        if to - read <= rest {
            continue;
        }
        let message = format!(
            "Nothing moves in “{}” from {from:.1} s to {to:.1} s, and it is read by {read:.1} s. Have something happen there, such as what the words are about doing it, or make the scene shorter.",
            scene.name
        );
        out.push(about(from, to, message));
    }
    out
}

/// None for a scene that cannot be drawn, which is told elsewhere.
fn watch(shot: &Shot, scene: &Scene, renderer: &Renderer, known: &Known) -> Option<Watched> {
    let ready = shot.unlabelled(scene).ok()?;
    let key: [u8; 32] = Sha256::digest(serde_json::to_vec(&ready).ok()?).into();
    if let Some(had) = known.lock().unwrap().get(&key) {
        return Some(had.clone());
    }
    let fps = |looks: u32| ((MOST / scene.seconds) as u32).clamp(1, looks);
    let side = ready.width.max(ready.height) as f32;
    let look = |fps: u32, patient: bool| {
        let mut frames = Frames { scale: (SIDE / side).min(1.0), ..Frames::of(&ready, fps) };
        // Only the first minutes of a very long scene.
        frames.range.end = frames.range.end.min(MOST as u32);
        let ends = f64::from(frames.range.end) / f64::from(fps);
        let mut watching = Watching::default();
        let mut begun = Instant::now();
        let drawn = renderer.draw(&ready, &frames, |frame| {
            watching.see(f64::from(frame.number) / f64::from(fps), frame.pixels);
            match frame.number {
                // Getting ready is not part of what a frame takes.
                0 => begun = Instant::now(),
                4 if !patient && begun.elapsed() / 4 * frames.range.end > TOO_LONG => {
                    return Err(RenderError::Stopped);
                }
                _ => {}
            }
            Ok(())
        });
        drawn.map(|_| watching.done(ends.min(scene.seconds)))
    };
    let seen = match look(fps(LOOKS), false) {
        Err(RenderError::Stopped) => look(fps(FEWER), true),
        seen => seen,
    };
    let seen = seen.ok()?;
    let mut known = known.lock().unwrap();
    if known.len() >= KEPT {
        known.clear();
    }
    known.insert(key, seen.clone());
    Some(seen)
}

/// Frames that are seen one after another.
#[derive(Default)]
struct Watching {
    before: Vec<u8>,
    begins: Option<f64>,
    empty: f64,
    /// When something last changed, and until when nothing has since.
    changed: f64,
    same: f64,
    still: Vec<(f64, f64)>,
}

impl Watching {
    fn see(&mut self, at: f64, pixels: &[u8]) {
        if self.begins.is_none() {
            match empty(pixels) {
                true => self.empty = at,
                false => self.begins = Some(at),
            }
        }
        if self.before.is_empty() || moved(&self.before, pixels) {
            self.stood();
            self.before = pixels.to_vec();
            self.changed = at;
        }
        self.same = at;
    }
    fn stood(&mut self) {
        // Before anything is there, it is empty and not still.
        if self.begins.is_some_and(|begins| begins <= self.changed) && self.same > self.changed {
            self.still.push((self.changed, self.same));
        }
    }
    fn done(mut self, seconds: f64) -> Watched {
        self.same = seconds;
        self.stood();
        let begins = self.begins.unwrap_or(seconds);
        Watched { nothing: self.begins.is_none(), begins, empty: self.empty, still: self.still }
    }
}

fn apart(a: &[u8; 4], b: &[u8; 4]) -> bool {
    a.iter().zip(b).any(|(a, b)| a.abs_diff(*b) > CHANGE)
}

/// Whether enough differs from the frame that it is held to for anyone to see it. What moves slowly is held to
/// where it was, so it adds up.
fn moved(before: &[u8], now: &[u8]) -> bool {
    let (before, now) = (before.as_chunks::<4>().0, now.as_chunks::<4>().0);
    let changed = before.iter().zip(now).filter(|(a, b)| apart(a, b)).count();
    changed > now.len() / SHARE
}

/// Whether a frame is one color from edge to edge.
fn empty(pixels: &[u8]) -> bool {
    let pixels = pixels.as_chunks::<4>().0;
    let others = pixels.iter().filter(|pixel| apart(pixel, &pixels[0])).count();
    others <= pixels.len() / SHARE
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sees_when_it_begins_and_when_it_stands() {
        let paper = [250, 250, 250, 255].repeat(400);
        let mut dot = paper.clone();
        dot[40..56].fill(0);
        let mut there = paper.clone();
        there[80..96].fill(0);
        let mut watching = Watching::default();
        for (n, frame) in [&paper, &paper, &dot, &there, &there, &there].into_iter().enumerate() {
            watching.see(n as f64, frame);
        }
        let seen = watching.done(6.0);
        assert_eq!(
            seen,
            Watched { nothing: false, begins: 2.0, empty: 1.0, still: vec![(3.0, 6.0)] }
        );
        let mut nothing = Watching::default();
        nothing.see(0.0, &paper);
        assert_eq!(nothing.done(2.0), Watched { nothing: true, begins: 2.0, ..Watched::default() });
    }
}
