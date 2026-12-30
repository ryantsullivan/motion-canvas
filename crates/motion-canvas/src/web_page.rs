//! A clip as one HTML file that plays anywhere, offline, and in which its words, numbers and timing can be
//! changed. The page is `canvas/player`, and `canvas/player/film.ts` has the shape of what is put in it.

use std::path::Path;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use canvas_tsx::Edit;
use clip_model::code_file;
use serde_json::{Value, json};

use crate::begins;
use crate::code;
use crate::data::CHARTS;
use crate::export::{Film, Job, Order, Part, Plan};
use crate::film::Shot;
use crate::machine;
use crate::pictures::put;
use crate::scene::picture_type;
use crate::sound;
use crate::speech::LABELLED;
use crate::style::MODULE;
use crate::timeline;

/// Make the file `to`.
pub(crate) fn make(
    shot: &Shot,
    order: &Order,
    plan: &Plan,
    to: &Path,
    job: &Job,
) -> Result<Film, String> {
    let missing = "This build has no page to put the clip in.";
    let page = shot.web.as_ref().ok_or(missing)?.join("player/player.html");
    let page = std::fs::read_to_string(page).map_err(|_| missing)?;
    let mut scenes = Vec::new();
    for part in &plan.parts {
        scenes.push(scene(shot, order, part, plan.fps)?);
    }
    let mut notes = Vec::new();
    let mut address = None;
    if !order.silent {
        let heard = sound::for_film(shot, order.scene.as_deref(), plan.fps, plan.frames.clone());
        notes.extend(heard.notes);
        if let Some(wav) = &heard.file {
            let (kind, bytes) = match machine::small_sound(wav) {
                Some(small) => small,
                None => ("audio/wav", std::fs::read(wav).map_err(unwritten)?),
            };
            address = Some(data(kind, &bytes));
        }
    }
    let size = &shot.contents.clip.size;
    let title = &shot.contents.clip.title;
    let framed = plan.framing.map_or((size.width, size.height), |f| (f.width, f.height));
    let frame =
        plan.framing.map(|f| json!({ "width": f.width, "height": f.height, "fill": f.fill }));
    let film = json!({
        "title": title,
        "width": size.width,
        "height": size.height,
        "frame": frame,
        "look": {
            "module": shot.style.module(),
            "fonts": shot.style.font_css() + &shot.style.letters_css(),
            "paper": shot.style.paper(),
        },
        "scenes": scenes,
        "sound": address,
    });
    // Nothing in it may read as the end of its script.
    let film = film.to_string().replace('<', "\\u003c");
    let page = fill(&page, &[("%TITLE%", &plain(title)), ("%FILM%", &film)]).ok_or(missing)?;
    if job.stopped() {
        return Err("The export was stopped.".into());
    }
    put(to, page.as_bytes())?;
    Film::of(shot, order, plan, to, framed, address.is_some(), notes)
}

fn unwritten(error: std::io::Error) -> String {
    format!("The page could not be written: {error}.")
}

/// Put each text in the place of its mark. The marks come in this order, and what is put in is not looked
/// through again.
fn fill(page: &str, texts: &[(&str, &str)]) -> Option<String> {
    let (mut out, mut rest) = (String::new(), page);
    for (mark, text) in texts {
        let (before, after) = rest.split_once(mark)?;
        out.extend([before, text]);
        rest = after;
    }
    Some(out + rest)
}

/// Text for HTML.
fn plain(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;")
}

fn data(kind: &str, bytes: &[u8]) -> String {
    format!("data:{kind};base64,{}", STANDARD.encode(bytes))
}

fn scene(shot: &Shot, order: &Order, part: &Part, fps: u32) -> Result<Value, String> {
    let scene = part.scene;
    // It says why a scene cannot be drawn, and has read its pictures.
    let ready = order.ready(shot, scene)?;
    let pictures = ready.images.iter().map(|(name, bytes)| {
        let kind = picture_type(name).unwrap_or("application/octet-stream");
        (name.clone(), json!(data(kind, bytes)))
    });
    let pictures: serde_json::Map<_, _> = pictures.collect();
    // The page has these two itself.
    let mut modules = ready.modules;
    modules.retain(|name, _| name != MODULE && name != CHARTS);
    let empty = timeline::empty();
    let source = &shot.contents.files[&code_file(&scene.id)];
    let (mut code, mut words) = (ready.code, Vec::new());
    if let Some((marked, found)) = with_marks(&scene.id, source) {
        // Under the label of an AI voice, the scene is a module of its own.
        match modules.get_mut(LABELLED) {
            Some(own) => *own = marked,
            None => code = marked,
        }
        words = found;
    }
    let mut out = json!({
        "id": scene.id,
        "name": scene.name,
        "code": code,
        "words": words,
        "timeline": shot.contents.timelines.get(&scene.id).unwrap_or(&empty),
        "length": ready.length,
        "pictures": pictures,
        "modules": modules,
    });
    if let Some((how, _)) = part.begins {
        out[begins::FIELD] =
            json!({ "with": how.how, "seconds": how.seconds, "x": how.x, "y": how.y });
    }
    if !part.whole {
        let seconds = |frame: u32| f64::from(frame) / f64::from(fps);
        out["part"] = json!([seconds(part.frames.start), seconds(part.frames.end)]);
    }
    Ok(out)
}

/// The compiled code of a scene with a mark in the place of each text that its source spells out, and those
/// texts. The page puts them back, or others.
fn with_marks(id: &str, source: &str) -> Option<(String, Vec<Value>)> {
    let elements = code::outline(id, source).ok()?;
    let mut now = source.to_string();
    let mut marked: Vec<(String, String, String)> = Vec::new();
    for element in &elements {
        for (run, text) in element.texts.iter().enumerate() {
            // The space beside other text stays, whatever is written.
            let words = text.trim();
            if words.is_empty() {
                continue;
            }
            // An edit can give another element a new id.
            let Some(target) = code::follow(id, source, &now).remove(&element.id) else { continue };
            let mark = format!("WORDS{}HERE", marked.len());
            if source.contains(&mark) {
                return None;
            }
            let run = (element.texts.len() > 1).then_some(run);
            let edit = Edit::SetText { id: target, text: text.replacen(words, &mark, 1), run };
            if let Ok(edited) = code::edit(id, &now, &[edit]) {
                now = edited.source;
                marked.push((mark, element.id.clone(), words.to_string()));
            }
        }
    }
    let code = code::compile(id, &now).ok()?.code;
    // Each has to be there once, or a change would show in some places and not in others.
    if marked.iter().any(|(mark, ..)| code.matches(mark.as_str()).count() != 1) {
        return None;
    }
    let words = marked
        .into_iter()
        .map(|(mark, element, text)| json!({ "key": mark, "element": element, "text": text }));
    Some((code, words.collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marks_the_words_of_a_scene() {
        let source = "export default () => (\n  <g>\n    <text data-dc-id=\"a\">\n      It’s <tspan>\"new\"</tspan> today\n    </text>\n    <text>{1 + 1}</text>\n    <text data-dc-id=\"b\">Last</text>\n  </g>\n);\n";
        let (code, words) = with_marks("s", source).unwrap();
        let texts: Vec<_> = words.iter().map(|w| w["text"].as_str().unwrap()).collect();
        assert_eq!(texts, ["It’s", "today", "\"new\"", "Last"], "{code}");
        for word in &words {
            assert!(code.contains(word["key"].as_str().unwrap()), "{code}");
        }
        assert_eq!(words[3]["element"], "b");
        assert!(!code.contains("today") && code.contains("1 + 1"), "{code}");
    }

    #[test]
    fn fills_a_page_once() {
        let page = "<title>%TITLE%</title>%FILM%";
        let filled = fill(page, &[("%TITLE%", "%FILM%"), ("%FILM%", "x")]);
        assert_eq!(filled.unwrap(), "<title>%FILM%</title>x");
    }
}
