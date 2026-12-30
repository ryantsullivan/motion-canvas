//! How long an export will take. It is said before one starts, so nobody waits for a file that they would
//! have made smaller. A few frames of each scene are drawn to find out, and each export corrects the next.

use std::collections::HashMap;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use canvas_motion::{Frames, RenderError, Renderer};
use clip_model::Scene;
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::export::{Format, Order, Part, Plan};
use crate::film::Shot;
use crate::footage;
use crate::framing;
use crate::media::version_of;

/// How many frames of a scene are drawn to see how long one takes.
const SAMPLES: u32 = 4;
/// How many answers are kept.
const KEPT: usize = 500;

/// What an export comes to, before it is made.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Cost {
    /// How long the film is.
    pub seconds: f64,
    pub frames: u64,
    pub width: u32,
    pub height: u32,
    /// How many seconds it will take to make, more or less.
    pub takes: f64,
}

/// How long one processor needs, in seconds.
#[derive(Clone, Copy, Debug, Default)]
struct Drawing {
    /// Until the first frame of a scene.
    start: f64,
    /// For each frame after that.
    frame: f64,
    /// To read the scene's videos, for each frame. All processors do that together.
    film: f64,
    /// Until the first picture of a video is there.
    begin: f64,
}

type Key = [u8; 32];

#[derive(Default)]
pub struct Pace {
    drawings: Mutex<HashMap<Key, Drawing>>,
    /// How much longer than worked out the last exports took, by format.
    off: Mutex<HashMap<Format, f64>>,
}

/// Seconds of one processor to write a million pixels, measured on a cloud machine with four.
fn writing(format: Format) -> f64 {
    match format {
        Format::Mp4 => 0.016,
        Format::Gif => 0.034,
        Format::WebM => 0.060,
        Format::Mov | Format::Otio => 0.018,
        Format::Frames | Format::Png => 0.014,
        // Nothing is drawn.
        Format::Html | Format::Lottie => 0.0,
    }
}

fn processors() -> f64 {
    thread::available_parallelism().map_or(2.0, |n| n.get() as f64)
}

impl Pace {
    /// Work out an export. Draws some frames of the scenes that it has not seen before.
    pub fn cost(&self, shot: &Shot, order: &Order, renderer: &Renderer) -> Result<Cost, String> {
        let plan = order.plan(shot)?;
        if order.format == Format::Html {
            let size = &shot.contents.clip.size;
            let framed = plan.framing.map(|framing| (framing.width, framing.height));
            let (width, height) = framed.unwrap_or((size.width, size.height));
            return Ok(Cost {
                seconds: plan.seconds(),
                frames: plan.count(),
                width,
                height,
                takes: 1.0,
            });
        }
        let mut ready = Vec::new();
        for part in &plan.parts {
            let scene = order.ready(shot, part.scene)?;
            ready.push((part, key(shot, part.scene, &scene, &plan)?, scene));
        }
        let (width, height) = match ready.first() {
            Some((_, _, scene)) => framed(&plan, scene)?,
            None => (0, 0),
        };
        let new: Vec<_> = {
            let known = self.drawings.lock().unwrap();
            ready.iter().filter(|(_, key, _)| !known.contains_key(key)).collect()
        };
        let next = Mutex::new(new.into_iter());
        thread::scope(|scope| {
            let work = || {
                loop {
                    let Some((part, key, scene)) = next.lock().unwrap().next() else { break };
                    let drawing = match footage::has_film(&shot.contents, &part.scene.id) {
                        true => sample_film(shot, part.scene, scene, &plan, renderer),
                        false => Some(sample(scene, &over(scene, plan.scale), renderer)),
                    };
                    // It is tried again the next time, when the file may be whole.
                    let Some(drawing) = drawing else { continue };
                    let mut known = self.drawings.lock().unwrap();
                    if known.len() >= KEPT {
                        known.clear();
                    }
                    known.insert(*key, drawing);
                }
            };
            (0..processors() as usize).for_each(|_| {
                scope.spawn(work);
            });
        });
        let keys: Vec<_> = ready.iter().map(|(part, key, _)| (*part, *key)).collect();
        let off = self.off.lock().unwrap().get(&order.format).copied().unwrap_or(1.0);
        let takes =
            self.work(&keys, &plan, order.format, (width, height)).unwrap_or_default() * off;
        Ok(Cost { seconds: plan.seconds(), frames: plan.count(), width, height, takes })
    }

    /// How long all of it takes with every processor at work, if each scene has been looked at.
    fn work(
        &self,
        parts: &[(&Part, Key)],
        plan: &Plan,
        format: Format,
        (width, height): (u32, u32),
    ) -> Option<f64> {
        let known = self.drawings.lock().unwrap();
        let mut all = 0.0;
        for (part, key) in parts {
            let Drawing { start, frame, film, begin } = *known.get(key)?;
            let count = part.frames.len() as f64;
            // Each processor starts the scene for itself.
            all += start * processors().min(count) + frame * count;
            all += (begin + film * count) * processors();
        }
        let pixels = f64::from(width) * f64::from(height) / 1e6;
        all += plan.count() as f64 * pixels * writing(format);
        Some(all / processors())
    }

    /// Take note of how long an export really took.
    pub fn learn(&self, shot: &Shot, order: &Order, took: Duration) {
        let learn = || -> Option<()> {
            let plan = order.plan(shot).ok()?;
            // Videos differ too much from each other to say something about other clips.
            if plan.parts.iter().any(|it| footage::has_film(&shot.contents, &it.scene.id)) {
                return None;
            }
            // Short ones say little.
            if took < Duration::from_secs(2) {
                return None;
            }
            let mut parts = Vec::new();
            let mut size = (0, 0);
            for part in &plan.parts {
                let scene = order.ready(shot, part.scene).ok()?;
                size = framed(&plan, &scene).ok()?;
                parts.push((part, key(shot, part.scene, &scene, &plan).ok()?));
            }
            let thought = self.work(&parts, &plan, order.format, size)?;
            let off = (took.as_secs_f64() / thought.max(0.1)).clamp(0.1, 10.0);
            self.off.lock().unwrap().insert(order.format, off);
            Some(())
        };
        learn();
    }
}

/// The size of a finished frame.
fn framed(plan: &Plan, scene: &canvas_motion::Scene) -> Result<(u32, u32), String> {
    let frames = Frames { fps: plan.fps, range: 0..1, scale: plan.scale };
    framing::size(plan.framing, &frames, scene)
}

fn key(shot: &Shot, of: &Scene, scene: &canvas_motion::Scene, plan: &Plan) -> Result<Key, String> {
    let mut hash = Sha256::new();
    hash.update(plan.scale.to_le_bytes());
    for (_, piece) in footage::pieces(&shot.contents, &of.id) {
        // How many frames are read for a second counts here, and which file it is now.
        hash.update(plan.fps.to_le_bytes());
        let file = footage::film_file(&shot.root, &shot.folder, &piece.src);
        hash.update(file.map(|file| version_of(&file)).unwrap_or_default());
    }
    hash.update(serde_json::to_vec(scene).map_err(|e| e.to_string())?);
    Ok(hash.finalize().into())
}

/// A few frames of a scene, spread over it.
fn over(scene: &canvas_motion::Scene, scale: f32) -> Frames {
    // Frames at a low rate are far apart.
    let fps = (f64::from(SAMPLES) / scene.length.max(0.1)).ceil().max(1.0) as u32;
    let count = ((scene.length * f64::from(fps)) as u32).max(1);
    let first = count.saturating_sub(SAMPLES) / 2;
    Frames { fps, range: first..count.min(first + SAMPLES), scale }
}

/// The same for a scene with a video, where frames far apart would mean reading all of it: a second from
/// the middle of its longest video is read, and a few frames of that are drawn. Nothing when a video cannot be read.
fn sample_film(
    shot: &Shot,
    of: &Scene,
    scene: &canvas_motion::Scene,
    plan: &Plan,
    renderer: &Renderer,
) -> Option<Drawing> {
    let all = ((scene.length * f64::from(plan.fps)) as u32).max(1);
    // From when to when each piece shows.
    let shown = footage::pieces(&shot.contents, &of.id).into_iter().map(|(_, piece)| {
        let end = (piece.at + piece.end - piece.from()).min(scene.length);
        (piece.at.min(end), end)
    });
    let shown: Vec<_> = shown.collect();
    let (from, to) = shown
        .iter()
        .copied()
        .max_by(|a, b| (a.1 - a.0).total_cmp(&(b.1 - b.0)))
        .unwrap_or_default();
    let share = shown.iter().map(|(from, to)| to - from).sum::<f64>() / scene.length.max(0.1);
    let middle = (from + to) / 2.0 * f64::from(plan.fps);
    let start = (middle as u32).min(all - 1);
    let one = Frames { fps: plan.fps, range: start..start + 1, scale: plan.scale };
    let range = start..all.min(start + plan.fps.max(2)).max(start + 1);
    let mut more = Frames { fps: plan.fps, range, scale: plan.scale };
    let read = |frames: &Frames| {
        let mut scene = scene.clone();
        let began = Instant::now();
        let footage = shot.footage(of, &mut scene, frames, || false).ok()?;
        Some((began.elapsed().as_secs_f64(), scene, footage))
    };
    // What it takes to begin is not a part of each frame.
    let (begin, ..) = read(&one)?;
    // The footage keeps the pictures there until the frames are drawn.
    let (took, scene, _footage) = read(&more)?;
    let film = (took - begin).max(0.0) / f64::from((more.range.end - start).max(2) - 1);
    let film = film * share.min(1.0);
    more.range.end = more.range.end.min(start + SAMPLES);
    Some(Drawing { film, begin, ..sample(&scene, &more, renderer) })
}

/// Draw a few frames of a scene. One that cannot be drawn costs nothing here, and the export says why.
fn sample(scene: &canvas_motion::Scene, frames: &Frames, renderer: &Renderer) -> Drawing {
    let renderer = Renderer { workers: 1, ..renderer.clone() };
    let began = Instant::now();
    let mut times = Vec::new();
    let _ = renderer.draw(scene, frames, |_| -> Result<(), RenderError> {
        times.push(began.elapsed().as_secs_f64());
        Ok(())
    });
    let (Some(start), Some(end)) = (times.first(), times.last()) else {
        return Drawing::default();
    };
    let more = times.len().saturating_sub(1).max(1) as f64;
    Drawing { start: *start, frame: (end - start) / more, ..Drawing::default() }
}
