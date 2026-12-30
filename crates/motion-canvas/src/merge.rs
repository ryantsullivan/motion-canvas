//! Making one scene of two that follow each other, as the canvas does (`mergeScenes` in `canvas/src/clip.ts`).

use canvas_engine::ToolError;
use clip_model::{
    Caption, Clip, Extra, LONGEST, SCRIPT, Scene, captions_language, code_file, millis, narration,
    read_captions, write_captions,
};
use serde_json::{Value, json};

use crate::edits::no_scene;
use crate::footage::speaks;
use crate::live::Contents;
use crate::script::say;
use crate::tools::err;

/// The texts that are not empty, one after the other.
fn joined(between: &str, texts: [&str; 2]) -> String {
    let some = texts.into_iter().map(str::trim).filter(|text| !text.is_empty());
    some.collect::<Vec<_>>().join(between)
}

/// The field of a scene with the scenes that went into it, and when each begins in it.
const MERGED: &str = "merged";

fn became(extra: &Extra) -> Vec<(String, f64)> {
    let list = extra.get(MERGED).and_then(Value::as_array).into_iter().flatten();
    list.filter_map(|it| Some((it["id"].as_str()?.into(), it["at"].as_f64()?))).collect()
}

/// Where a scene is now: itself, or the one it was merged into with the time that it begins there.
pub(crate) fn place<'a>(clip: &'a Clip, id: &str) -> Option<(&'a Scene, f64)> {
    if let Some(scene) = clip.scene(id) {
        return Some((scene, 0.0));
    }
    clip.scenes.iter().find_map(|scene| {
        let (_, at) = became(&scene.extra).into_iter().find(|(gone, _)| gone == id)?;
        Some((scene, at))
    })
}

/// Merge the scene `id` with the one after it. The scene that stays is the one that is drawn, or else the
/// first. It is as long as both, with the words, the narration, the captions and
/// the sounds of both.
pub(crate) fn with_next(to: &mut Contents, id: &str) -> Result<(), ToolError> {
    let Some(at) = to.clip.scenes.iter().position(|scene| scene.id == id) else {
        return no_scene(&to.clip, id);
    };
    let Some(second) = to.clip.scenes.get(at + 1).cloned() else {
        return err(format!("`{id}` is the last scene, so there is none after it to merge with."));
    };
    let first = to.clip.scenes[at].clone();
    let drawn = |scene: &Scene| to.files.contains_key(&code_file(&scene.id));
    if drawn(&first) && drawn(&second) {
        return err(format!(
            "`{}` and `{}` are both drawn, and two drawings cannot be merged. Draw both in one with write_scene, and then remove the other.",
            first.id, second.id
        ));
    }
    let seconds = (millis(first.seconds) + millis(second.seconds)) as f64 / 1000.0;
    if seconds > LONGEST {
        return err(format!("Together they would be longer than {LONGEST} seconds."));
    }
    let second_stays = drawn(&second);
    let (stays, goes) = if second_stays { (&second, &first) } else { (&first, &second) };
    let script = to.files.get(SCRIPT).map_or("", String::as_str);
    let said = [&first, &second].map(|scene| narration(script, &scene.id).unwrap_or_default());
    let said = joined("\n\n", [&said[0], &said[1]]);
    let narrated = to.clip.audio.iter().any(|cue| {
        cue.kind == "narration"
            && !cue.extra.contains_key("element")
            && !cue.muted
            && cue.extra.get("scene").and_then(Value::as_str) == Some(&second.id)
    });
    for cue in &mut to.clip.audio {
        let of = cue.extra.get("scene").and_then(Value::as_str);
        let (in_first, in_second) = (of == Some(&*first.id), of == Some(&*second.id));
        if !in_first && !in_second {
            continue;
        }
        // What belongs to the drawing that stays goes on with it. The rest comes after the first scene.
        let later = in_second
            && !cue.extra.contains_key("element")
            && (!second_stays || cue.kind == "narration");
        if later {
            let at = cue.extra.get("at").and_then(Value::as_f64).unwrap_or_default();
            cue.extra.insert("at".into(), json!(((at + first.seconds) * 1000.0).round() / 1000.0));
        }
        cue.extra.insert("scene".into(), json!(stays.id));
    }
    // Undo leaves what people said alone, so the comments on the scene that goes find their place by this.
    let mut extra = stays.extra.clone();
    let mut gone: Vec<(String, f64)> = became(&stays.extra);
    let by = if second_stays { 0.0 } else { first.seconds };
    gone.push((goes.id.clone(), by));
    gone.extend(became(&goes.extra).into_iter().map(|(id, at)| (id, at + by)));
    let gone = gone.iter().map(|(id, at)| json!({ "id": id, "at": millis(*at) as f64 / 1000.0 }));
    extra.insert(MERGED.into(), gone.collect());
    // It takes over from the scene before as the first of them did.
    extra.shift_remove(crate::begins::FIELD);
    if let Some(begins) = first.extra.get(crate::begins::FIELD) {
        extra.insert(crate::begins::FIELD.into(), begins.clone());
    }
    let merged = Scene {
        extra,
        name: first.name.clone(),
        seconds,
        words: joined(" ", [&first.words, &second.words]),
        picture: joined(" ", [&first.picture, &second.picture]),
        hidden: first.hidden && second.hidden,
        ..stays.clone()
    };
    say(to, &stays.id, &said);
    say(to, &goes.id, "");
    to.timelines.remove(&goes.id);
    to.clip.scenes.splice(at..at + 2, [merged]);
    // Captions go with what is said, so those of the second scene come after the first, as its narration
    // does. What is said in a video goes on at its time.
    let in_film = second_stays && !narrated && speaks(to, &second.id);
    let later = if in_film { 0.0 } else { first.seconds };
    for (_, text) in to.files.iter_mut().filter(|(file, _)| captions_language(file).is_some()) {
        let Ok(mut captions) = read_captions(text) else { continue };
        let of = |it: &Caption| [&first.id, &second.id].contains(&&it.scene);
        if !captions.iter().any(of) {
            continue;
        }
        for caption in captions.iter_mut().filter(|it| of(it)) {
            if caption.scene == second.id {
                caption.at += later;
                caption.until += later;
            }
            caption.scene.clone_from(&stays.id);
        }
        *text = write_captions(&captions, &to.clip);
    }
    Ok(())
}
