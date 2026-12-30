//! The videos in a clip's scenes. A track in a timeline lists the pieces of files that play, and
//! everything else about them follows from that: their frames, their sound and what is wrong.

use std::path::{Path, PathBuf};

use canvas_motion::{Footage, Frames, Piece, RenderError, Scene as Drawn};
use clip_model::{Cue, Extra, Scene};
use serde_json::{Value, json};

use crate::live::Contents;
use crate::media::{Media, film_type};
use crate::store::inside;
use crate::timeline::TRACKS;

/// The field of a track with its pieces.
const FILM: &str = "film";
/// A cut of less than this is not worth a word: files are often a frame shorter than they say.
const CLOSE: f64 = 0.1;

/// The pieces of a scene, each with its element.
pub fn pieces(contents: &Contents, scene: &str) -> Vec<(String, Piece)> {
    let tracks = contents.timelines.get(scene).and_then(|timeline| timeline.get(TRACKS));
    let tracks = tracks.and_then(Value::as_object).into_iter().flatten();
    tracks
        .flat_map(|(element, track)| {
            let pieces = track[FILM].as_array().into_iter().flatten();
            pieces.filter_map(|piece| {
                Some((element.clone(), serde_json::from_value(piece.clone()).ok()?))
            })
        })
        .collect()
}

/// Where the file of a piece is, when its name is one that a clip can use.
pub fn film_file(root: &Path, folder: &Path, src: &str) -> Option<PathBuf> {
    own_film(root, folder, src).filter(|_| src.starts_with("media/"))
}

/// The same anywhere in the clip's folder, as the sounds of a clip may be.
pub fn own_film(root: &Path, folder: &Path, src: &str) -> Option<PathBuf> {
    let plain = src.split('/').all(|part| !part.is_empty() && !part.starts_with('.'));
    let ours = !src.contains(['\\', ':']) && film_type(src).is_some();
    let file = folder.join(src);
    (plain && ours && file.is_file() && inside(root, &file)).then_some(file)
}

/// The sound of the videos, as cues for the mixer. They are worked out from the pieces and never kept,
/// so a trim or a split of a video is one of its sound too. `sounds` says whether a file has any.
pub fn cues(contents: &Contents, mut sounds: impl FnMut(&str) -> bool) -> Vec<Cue> {
    let mut out = Vec::new();
    for Scene { id, seconds, .. } in contents.clip.scenes.iter().filter(|scene| !scene.hidden) {
        for (number, (element, piece)) in pieces(contents, id).into_iter().enumerate() {
            // What goes past the end of the scene is not heard either.
            let end = piece.end.min(piece.from() + seconds - piece.at);
            if piece.muted == Some(true) || end <= piece.from() || !sounds(&piece.src) {
                continue;
            }
            let fields = json!({
                "src": piece.src, "scene": id, "at": piece.at, "in": piece.from(), "out": end,
            });
            let Value::Object(mut extra) = fields else { unreachable!("it is an object") };
            if let Some(gain) = piece.gain {
                extra.insert("gain".into(), json!(gain));
            }
            out.push(Cue {
                id: format!("film-{id}-{element}-{number}"),
                kind: "media".into(),
                muted: false,
                extra: Extra::from_iter(extra),
            });
        }
    }
    out
}

/// What is wrong with the videos of a clip, as sentences.
pub fn problems(media: &Media, root: &Path, folder: &Path, contents: &Contents) -> Vec<String> {
    let mut out = Vec::new();
    for scene in &contents.clip.scenes {
        for (element, piece) in pieces(contents, &scene.id) {
            let src = &piece.src;
            let which = format!("In the scene `{}`, the video `{element}`", scene.id);
            let Some(file) = film_file(root, folder, src) else {
                out.push(format!("{which} plays `{src}`, which is not in the clip's folder."));
                continue;
            };
            if piece.at >= scene.seconds {
                out.push(format!(
                    "{which} has a part that starts at {} s, after the scene has ended.",
                    piece.at
                ));
            }
            // Without ffmpeg there is no telling, and an export says so.
            let Some(seconds) = media.film(&file).and_then(|film| film.seconds) else { continue };
            if piece.end > seconds + CLOSE {
                out.push(format!(
                    "{which} plays `{src}` up to {} s, and the file ends at {seconds:.1} s. It stays on its last picture from there.",
                    piece.end
                ));
            }
        }
    }
    out.dedup();
    out
}

/// Whether a scene shows any video.
pub fn has_film(contents: &Contents, scene: &str) -> bool {
    !pieces(contents, scene).is_empty()
}

/// Whether a video of a scene is heard, as far as the clip says.
pub fn speaks(contents: &Contents, scene: &str) -> bool {
    pieces(contents, scene).iter().any(|(_, piece)| piece.muted != Some(true))
}

/// Have the frames ready that these frames of a scene show of its videos. Keep the answer until the
/// scene is drawn.
pub fn ready(
    media: &Media,
    (root, folder): (&Path, &Path),
    scene: &mut Drawn,
    frames: &Frames,
    stop: impl Fn() -> bool,
) -> Result<Footage, String> {
    let ffmpeg = media.ffmpeg().ok_or(
        "It shows a video, and this machine has no ffmpeg that works. Install ffmpeg and try again.",
    )?;
    let footage = ffmpeg.footage(scene, frames, |src| film_file(root, folder, src), stop);
    footage.map_err(|error| match error {
        RenderError::Stopped => "It was stopped.".into(),
        error => format!("Its video could not be read. {error}"),
    })
}
