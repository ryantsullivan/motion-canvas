//! An edit list: a folder with a film of each scene, the sound, and an OpenTimelineIO file that puts them in
//! order, to finish a clip in a video editor.

use std::path::Path;

use canvas_motion::Renderer;
use serde_json::{Value, json};

use crate::export::{Film, Format, Job, Order, Part, Plan, only_cuts, write_plan};
use crate::film::Shot;
use crate::pictures::Beside;
use crate::sound;

const SOUND: &str = "sound.wav";

/// Make the folder `to`. The films have no sound of their own, because music runs on from one scene into the
/// next.
pub(crate) fn make(
    shot: &Shot,
    order: &Order,
    plan: &Plan,
    to: &Path,
    renderer: &Renderer,
    job: &Job,
) -> Result<Film, String> {
    let folder = Beside::new(to)?;
    let name = to.file_name().and_then(|name| name.to_str()).unwrap_or("clip").to_string();
    let mut notes = Vec::new();
    let mut size = (0, 0);
    let mut films = Vec::new();
    for (n, Part { scene, frames, whole, .. }) in plan.parts.iter().enumerate() {
        let file = format!("{:02}-{}.mov", n + 1, scene.id);
        let one = Order {
            format: Format::Mov,
            scene: Some(scene.id.clone()),
            from: None,
            to: None,
            at: None,
            silent: true,
            ..order.clone()
        };
        // Its frames as they are in the clip. By itself a scene can round to one more or less.
        let part = Plan {
            parts: vec![Part { scene, frames: frames.clone(), whole: *whole, begins: None }],
            frames: 0..frames.len() as u64,
            ..*plan
        };
        let film = write_plan(shot, &one, &part, &folder.path().join(&file), renderer, job)?;
        size = (film.width, film.height);
        notes.extend(film.notes);
        films.push((&*scene.name, file, frames.len() as u64));
    }
    notes.extend(only_cuts(plan));
    let mut heard = None;
    if !order.silent {
        let sound = sound::for_film(shot, order.scene.as_deref(), plan.fps, plan.frames.clone());
        if let Some(file) = &sound.file {
            // Written anew, since a copy of a temporary file would be for this person's eyes only.
            let samples = std::fs::read(file).map_err(unwritten)?;
            std::fs::write(folder.path().join(SOUND), samples).map_err(unwritten)?;
            heard = Some(SOUND);
        }
        notes.extend(sound.notes);
    }
    let list = list(&shot.contents.clip.title, &films, heard, plan);
    let list = serde_json::to_vec_pretty(&list).map_err(|e| e.to_string())?;
    std::fs::write(folder.path().join(format!("{name}.otio")), list).map_err(unwritten)?;
    if job.stopped() {
        return Err("The export was stopped.".into());
    }
    let before = made_before(&to.join(format!("{name}.otio")));
    folder.finish(|name| before.iter().any(|old| old == name))?;
    Film::of(shot, order, plan, to, size, heard.is_some(), notes)
}

fn unwritten(error: std::io::Error) -> String {
    format!("The edit list could not be written: {error}.")
}

/// Where an edit list keeps the names of the files that came with it.
const MADE: &str = "motion-canvas";

/// The files that an earlier export put beside this edit list. Whatever else is there is somebody's own work,
/// also an edit list that a video editor saved.
fn made_before(list: &Path) -> Vec<String> {
    let list = std::fs::read(list).unwrap_or_default();
    let list: Value = serde_json::from_slice(&list).unwrap_or_default();
    let files = list["metadata"][MADE]["files"].as_array().into_iter().flatten();
    files.filter_map(|file| file.as_str().map(String::from)).collect()
}

/// The OpenTimelineIO file. The oldest version of each part, since every editor reads those.
fn list(title: &str, films: &[(&str, String, u64)], sound: Option<&str>, plan: &Plan) -> Value {
    let rate = f64::from(plan.fps);
    let time = |frames: u64| json!({ "OTIO_SCHEMA": "RationalTime.1", "rate": rate, "value": frames as f64 });
    let clip = |name: &str, file: &str, frames: u64| {
        let range = json!({
            "OTIO_SCHEMA": "TimeRange.1", "start_time": time(0), "duration": time(frames)
        });
        json!({
            "OTIO_SCHEMA": "Clip.1",
            "name": name,
            "source_range": range,
            "media_reference": {
                "OTIO_SCHEMA": "ExternalReference.1",
                // From the folder that this file is in.
                "target_url": file,
                "available_range": range,
            },
        })
    };
    let track = |name: &str, kind: &str, children: Vec<Value>| json!({ "OTIO_SCHEMA": "Track.1", "name": name, "kind": kind, "children": children });
    let scenes = films.iter().map(|(name, file, frames)| clip(name, file, *frames));
    let mut tracks = vec![track("Scenes", "Video", scenes.collect())];
    if let Some(file) = sound {
        tracks.push(track("Sound", "Audio", vec![clip("Sound", file, plan.count())]));
    }
    let files = films.iter().map(|(_, file, _)| file.as_str()).chain(sound);
    let files: Vec<_> = files.collect();
    json!({
        "OTIO_SCHEMA": "Timeline.1",
        "name": title,
        "global_start_time": null,
        "metadata": { MADE: { "files": files } },
        "tracks": { "OTIO_SCHEMA": "Stack.1", "name": "tracks", "children": tracks },
    })
}
