//! A clip as a Lottie file, for apps and pages that play those.

use std::ops::Range;
use std::path::Path;
use std::sync::atomic::Ordering;

use canvas_motion::{Lottie, Notes, RenderError, Renderer, Scene as Drawn};
use clip_model::Scene;

use crate::export::{Film, Job, Order, Part, Plan, only_cuts};
use crate::film::{Shot, said};
use crate::pictures::put;

/// Make the file `to`, or say all that keeps the clip from being one.
pub(crate) fn make(
    shot: &Shot,
    order: &Order,
    plan: &Plan,
    to: &Path,
    renderer: &Renderer,
    job: &Job,
) -> Result<Film, String> {
    let clip = &shot.contents.clip;
    let size = (clip.size.width, clip.size.height);
    // A quick look comes first, so that nobody waits for a file that cannot be.
    let mut cannot = Vec::new();
    for Part { scene, frames, .. } in &plan.parts {
        let [from, to] = [frames.start, frames.end].map(|n| f64::from(n) / f64::from(plan.fps));
        let what = problems(&order.ready(shot, scene)?, from..to, renderer);
        let what = what.map_err(|e| undrawn(scene, e))?;
        cannot.extend(named(scene, &what));
        if job.stopped() {
            return Err(STOPPED.into());
        }
    }
    refuse(&cannot)?;
    let mut lottie = Lottie::new(&clip.title, size, plan.fps);
    let mut notes: Vec<String> = only_cuts(plan).into_iter().collect();
    for Part { scene, frames, .. } in &plan.parts {
        let ready = order.ready(shot, scene)?;
        let before = lottie.problems().len();
        let found = lottie.add(renderer, &ready, frames.clone(), || {
            job.done.fetch_add(1, Ordering::Relaxed);
            if job.stopped() { Err(RenderError::Stopped) } else { Ok(()) }
        });
        if job.stopped() {
            return Err(STOPPED.into());
        }
        let found = found.map_err(|e| undrawn(scene, e))?;
        cannot.extend(named(scene, &all(&lottie, before, &found)));
        notes.extend(said(&scene.id, &found));
    }
    refuse(&cannot)?;
    let mut file = lottie.finish();
    let framed = plan.framing.map_or(size, |framing| {
        framing.put_lottie(&mut file, order.behind(shot));
        (framing.width, framing.height)
    });
    put(to, file.to_string().as_bytes())?;
    Film::of(shot, order, plan, to, framed, false, notes)
}

const STOPPED: &str = "The export was stopped.";

fn undrawn(scene: &Scene, error: RenderError) -> String {
    format!("The scene “{}” could not be exported. {error}", scene.name)
}

fn named(scene: &Scene, what: &[String]) -> Option<String> {
    (!what.is_empty()).then(|| format!("“{}” has {}", scene.name, what.join(", ")))
}

fn refuse(cannot: &[String]) -> Result<(), String> {
    if cannot.is_empty() {
        return Ok(());
    }
    Err(format!(
        "A Lottie file cannot show all of this clip: {}. Draw that another way, or choose another \
         format.",
        cannot.join("; ")
    ))
}

/// What of these seconds of a scene a Lottie file could not show, such as "a filter, such as blur at 1.2 s".
/// It looks at a few moments of every second, so it takes a fraction of the time an export does.
pub fn problems(
    scene: &Drawn,
    seconds: Range<f64>,
    renderer: &Renderer,
) -> Result<Vec<String>, RenderError> {
    const A_SECOND: u32 = 4;
    let frame = |at: f64| (at * f64::from(A_SECOND)).ceil() as u32;
    let first = frame(seconds.start);
    let mut lottie = Lottie::new("", (scene.width, scene.height), A_SECOND);
    let notes = lottie.add(renderer, scene, first..frame(seconds.end), || Ok(()))?;
    Ok(all(&lottie, 0, &notes))
}

/// What stands in the way since `before`.
fn all(lottie: &Lottie, before: usize, notes: &Notes) -> Vec<String> {
    let html = (!notes.html.is_empty()).then(|| "HTML".to_owned());
    lottie.problems()[before..].iter().cloned().chain(html).collect()
}
