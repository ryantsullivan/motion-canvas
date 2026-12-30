//! The captions of a clip: Claude's tool for them, the files they come from and go to, and captions in
//! the picture.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use canvas_motion::Scene as Drawn;
use clip_model::{
    Caption, Clip, Extra, captions_file, captions_language, into_scenes, is_language, millis,
    read_captions, read_subtitles, srt, subtitles, vtt, write_captions,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::edits::no_scene;
use crate::live::Contents;
use crate::module::{MotionModule, clip_path};
use crate::presence::Work;
use crate::style::Style;
use crate::tools::{err, path_schema};

/// What draws them, in the renderer and in the preview.
const DRAWING: &str = include_str!("../js/captions.js");
const DRAWN: &str = "captions:drawing";
const SCENE: &str = "captions:scene";
/// The field of `clip.json` with how the captions look: `size`, `place`, `color` and `behind`.
pub const LOOK: &str = "captionLook";

/// The largest file of captions that can be brought in, in bytes.
pub const LARGEST: u64 = 1 << 20;
/// More characters a second than this are too many to read.
const FASTEST: f64 = 21.0;
/// More characters than this do not fit two lines.
const LONGEST: usize = 84;

/// How an export has the captions.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Show {
    /// In the picture itself.
    Picture,
    /// In a file beside the video.
    Srt,
    Vtt,
}

pub fn specs() -> Vec<ToolSpec> {
    vec![ToolSpec::new(
        "set_captions",
        "Write the clip's captions, or bring them in from an SRT or WebVTT file. What you write is marked for the person to check. Give `scene` to replace only the captions of that scene, and no `cues` in a list to take them away. The captions of a scene are in read_scene.",
        json!({
            "type": "object",
            "properties": {
                "path": path_schema(),
                "language": { "type": "string", "description": "A code such as `en` or `pt-BR`. When missing, the language the clip has captions in, or `en`." },
                "scene": { "type": "string", "description": "The scene's id. The whole clip when missing." },
                "cues": {
                    "type": "array",
                    "description": "All captions of the scene or of the clip. One or two short lines each, for as long as it takes to say or read them.",
                    "items": {
                        "type": "object",
                        "properties": {
                            "scene": { "type": "string", "description": "Not needed when `scene` is given." },
                            "at": { "type": "number", "minimum": 0, "description": "Seconds from the start of the scene." },
                            "until": { "type": "number", "exclusiveMinimum": 0 },
                            "text": { "type": "string" }
                        },
                        "required": ["at", "until", "text"]
                    }
                },
                "file": { "type": "string", "description": "An SRT or WebVTT file to take them from, in the project or by its whole path. Its times count from the start of the clip." },
                "look": {
                    "type": "object",
                    "description": "How all captions of the clip look. What is left out stays as it is.",
                    "properties": {
                        "size": { "type": "string", "enum": ["small", "normal", "large"] },
                        "place": { "type": "string", "enum": ["bottom", "middle", "top"] },
                        "color": { "type": "string", "description": "A hex value, such as `#ffffff`." },
                        "behind": { "type": "string", "enum": ["outline", "band", "none"], "description": "What keeps the words readable: an outline, or a band from edge to edge." }
                    }
                }
            },
            "required": ["path"]
        }),
    )]
}

/// The captions of a clip by language. A file that cannot be read is said and left out.
pub fn all(contents: &Contents) -> (BTreeMap<&str, Vec<Caption>>, Vec<String>) {
    let mut out = BTreeMap::new();
    let mut problems = Vec::new();
    for (path, text) in contents.files.iter().filter(|(path, _)| path.starts_with("captions/")) {
        let Some(language) = captions_language(path) else {
            problems.push(match path.ends_with(".json") {
                true => format!(
                    "`{path}` does not show, because its name is not a language, such as `en.json`."
                ),
                false => format!(
                    "`{path}` does not show as it is. Bring it in as captions with set_captions."
                ),
            });
            continue;
        };
        match read_captions(text) {
            Ok(captions) => drop(out.insert(language, captions)),
            Err(why) => problems.push(format!("`{path}` {why}.")),
        }
    }
    (out, problems)
}

/// The captions in a language, or in the first that has some.
pub fn chosen<'a>(
    contents: &'a Contents,
    language: Option<&str>,
) -> Option<(&'a str, Vec<Caption>)> {
    let mut all = all(contents).0;
    let some = all.iter().find(|(_, captions)| !captions.is_empty()).or(all.first_key_value());
    let name = language.or(some.map(|(name, _)| *name))?;
    all.remove_entry(name)
}

/// What a person who watches would stumble over, as sentences: in the clip, or in one scene.
pub fn problems(contents: &Contents, only: Option<&str>) -> Vec<String> {
    let (all, mut out) = all(contents);
    for (language, mut captions) in all {
        captions.retain(|it| only.is_none_or(|scene| it.scene == scene));
        let place = |id: &str| contents.clip.scenes.iter().position(|scene| scene.id == id);
        captions.sort_by_key(|it| (place(&it.scene), millis(it.at)));
        for (n, it) in captions.iter().enumerate() {
            let short: String = it.text.chars().take(24).collect();
            let which = format!("The `{language}` caption “{short}” in the scene `{}`", it.scene);
            let Some(scene) = contents.clip.scene(&it.scene) else {
                out.push(format!("{which} does not show, because there is no such scene."));
                continue;
            };
            let long = it.until - it.at;
            let letters = it.text.chars().count();
            if long <= 0.0 || it.at >= scene.seconds {
                out.push(format!("{which} does not show, because of its times."));
            } else if letters as f64 > FASTEST * long.max(0.5) + 5.0 {
                out.push(format!("{which} is there for {long:.1} s, too short to read it."));
            } else if letters > LONGEST {
                out.push(format!("{which} is too long for two lines. Make two of it."));
            }
            let next = captions.get(n + 1).filter(|next| next.scene == it.scene);
            if next.is_some_and(|next| millis(next.at) < millis(it.until)) {
                out.push(format!("{which} is still there when the next one comes."));
            }
        }
    }
    out
}

/// For Claude: which languages there are, and how many a person has yet to check.
pub fn summary(contents: &Contents) -> Value {
    let all = all(contents).0.into_iter().map(|(language, captions)| {
        let to_check = captions.iter().filter(|it| it.check).count();
        json!({ "language": language, "cues": captions.len(), "toCheck": to_check })
    });
    json!(all.collect::<Vec<_>>())
}

/// The captions of one scene, by language.
pub fn of_scene(contents: &Contents, scene: &str) -> Value {
    let all = all(contents).0.into_iter().filter_map(|(language, captions)| {
        let mine: Vec<Value> = captions
            .iter()
            .filter(|it| it.scene == scene)
            .map(|it| {
                let mut it = json!(it);
                it.as_object_mut().map(|it| it.shift_remove("scene"));
                it
            })
            .collect();
        (!mine.is_empty()).then(|| (language.to_string(), json!(mine)))
    });
    Value::Object(all.collect())
}

/// Have a scene draw its captions too, within `window`: what is seen of the scene, as left, top, width and
/// height.
pub fn burn(
    drawn: &mut Drawn,
    captions: &[Caption],
    scene: &str,
    style: &Style,
    look: Option<&Value>,
    window: Option<[f64; 4]>,
) {
    let mut mine: Vec<&Caption> = captions.iter().filter(|it| it.scene == scene).collect();
    if mine.is_empty() {
        return;
    }
    mine.sort_by_key(|it| millis(it.at));
    let mine: Vec<Value> = mine
        .into_iter()
        .map(|it| json!({ "at": it.at, "until": it.until, "text": it.text }))
        .collect();
    let all = [0.0, 0.0, f64::from(drawn.width), f64::from(drawn.height)];
    let [left, top, width, height] = window.unwrap_or(all);
    let own = |name: &str| look.and_then(|look| look.get(name)).cloned().unwrap_or(Value::Null);
    let look = json!({
        "left": left, "top": top, "width": width, "height": height, "font": style.sans(),
        "size": own("size"), "place": own("place"), "color": own("color"),
        "behind": own("behind"),
    });
    let code = format!(
        "import * as react from 'react';\nimport * as motion from '@motion';\n\
         import Scene from '{SCENE}';\nimport {{ captioned }} from '{DRAWN}';\n\
         export default captioned(Scene, {}, {look}, react, motion);\n",
        json!(mine)
    );
    let scene = std::mem::replace(&mut drawn.code, code);
    drawn.modules.insert(SCENE.into(), scene);
    drawn.modules.insert(DRAWN.into(), DRAWING.into());
}

/// The captions as a file of their own, for the whole clip or one scene, or only for the part between two
/// moments of it.
pub fn file(
    captions: &[Caption],
    clip: &Clip,
    scene: Option<&str>,
    part: Option<[f64; 2]>,
    kind: Show,
) -> String {
    let mut all = subtitles(captions, clip, scene);
    if let Some([from, to]) = part.map(|part| part.map(millis)) {
        all.retain(|it| it.to > from && it.from < to);
        for it in &mut all {
            it.from = it.from.max(from) - from;
            it.to = it.to.min(to) - from;
        }
    }
    if kind == Show::Vtt { vtt(&all) } else { srt(&all) }
}

/// The text of a file. Older programs write the letters of Windows, and some write UTF-16.
fn decoded(bytes: &[u8]) -> String {
    let wide = |rest: &[u8], unit: fn([u8; 2]) -> u16| {
        let units: Vec<u16> = rest.as_chunks::<2>().0.iter().map(|pair| unit(*pair)).collect();
        String::from_utf16_lossy(&units)
    };
    match bytes {
        [0xff, 0xfe, rest @ ..] => return wide(rest, u16::from_le_bytes),
        [0xfe, 0xff, rest @ ..] => return wide(rest, u16::from_be_bytes),
        _ => {}
    }
    /// What Windows-1252 has where Latin-1 has nothing to show, from 0x80 on.
    const OWN: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž',
        '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}',
        'ž', 'Ÿ',
    ];
    let letter = |b: &u8| match b {
        0x80..=0x9f => OWN[usize::from(b - 0x80)],
        b => char::from(*b),
    };
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.into();
    }
    let text = String::from_utf8_lossy(bytes);
    // One damaged letter among good ones does not make it another kind of text.
    let lost = text.matches(char::REPLACEMENT_CHARACTER).count();
    let good = text.chars().filter(|c| !c.is_ascii()).count() - lost;
    if lost > good { bytes.iter().map(letter).collect() } else { text.into_owned() }
}

/// Read a file of captions for a clip.
pub fn read(bytes: &[u8], clip: &Clip) -> Result<Vec<Caption>, String> {
    let text = &decoded(bytes);
    let captions = into_scenes(&read_subtitles(text)?, clip);
    if captions.is_empty() {
        return Err("All of its captions come after the end of the clip.".into());
    }
    Ok(captions)
}

fn from_file(root: &Path, file: &str, clip: &Clip) -> Result<Vec<Caption>, String> {
    let path = root.join(file);
    let about = std::fs::metadata(&path).map_err(|_| format!("There is no file `{file}`."))?;
    if about.len() > LARGEST {
        return Err(format!("`{file}` is larger than 1 MB, so it is not a file of captions."));
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("`{file}` could not be read: {e}."))?;
    read(&bytes, clip).map_err(|why| format!("`{file}`: {why}"))
}

/// Put captions in place of those of a scene, or of all.
pub fn put(
    to: &mut Contents,
    language: &str,
    scene: Option<&str>,
    new: Vec<Caption>,
) -> Result<(), String> {
    let path = captions_file(language);
    let mut kept = match to.files.get(&path) {
        Some(text) => read_captions(text).map_err(|why| format!("`{path}` {why}."))?,
        None => Vec::new(),
    };
    kept.retain(|it| scene.is_some_and(|scene| it.scene != scene));
    kept.extend(new);
    match kept.is_empty() {
        true => drop(to.files.remove(&path)),
        false => drop(to.files.insert(path, write_captions(&kept, &to.clip))),
    }
    Ok(())
}

/// Take away the captions of a scene that goes.
pub fn drop_scene(to: &mut Contents, scene: &str) {
    let all = all(to).0.into_iter();
    let languages: Vec<String> = all
        .filter(|(_, captions)| captions.iter().any(|it| it.scene == scene))
        .map(|(language, _)| language.to_string())
        .collect();
    for language in languages {
        // It was just read, so it can be.
        let _ = put(to, &language, Some(scene), Vec::new());
    }
}

/// Refuse a look that the drawing would not follow.
fn known_look(look: &serde_json::Map<String, Value>) -> Result<(), ToolError> {
    for (name, value) in look {
        let (known, allowed) = match name.as_str() {
            "size" => (
                ["small", "normal", "large"].map(Value::from).contains(value),
                "`small`, `normal` or `large`",
            ),
            "place" => (
                ["bottom", "middle", "top"].map(Value::from).contains(value),
                "`bottom`, `middle` or `top`",
            ),
            "behind" => (
                ["outline", "band", "none"].map(Value::from).contains(value),
                "`outline`, `band` or `none`",
            ),
            "color" => (value.as_str().is_some_and(is_hex), "a color such as `#ffd400`"),
            _ => {
                return err(format!(
                    "Captions have no `{name}`. They have `size`, `place`, `color` and `behind`."
                ));
            }
        };
        if !known {
            return err(format!("The `{name}` of captions is {allowed}."));
        }
    }
    Ok(())
}

fn is_hex(color: &str) -> bool {
    color
        .strip_prefix('#')
        .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
}

impl MotionModule {
    pub(crate) async fn set_captions(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let language = arg_opt_str(args, "language").map(String::from);
        if let Some(code) = language.as_deref().filter(|code| !is_language(code)) {
            return err(format!(
                "`{code}` is not the code of a language, such as `en` or `pt-BR`."
            ));
        }
        let (cues, file) = (args["cues"].is_array(), args["file"].is_string());
        if cues && file || !cues && !file && !args["look"].is_object() {
            return err(
                "Give the captions as `cues`, or a `file` to take them from. `look` can go without them.",
            );
        }
        let (args, root) = (args.clone(), self.root.clone());
        let scene = arg_opt_str(&args, "scene").map(String::from);
        let about = scene.clone();
        let work = move |clip: &Clip| match about.as_deref().and_then(|id| clip.scene(id)) {
            Some(scene) => Work::on_scene("Writing captions for", &scene.id, &scene.name),
            None => Work::on_clip("Writing captions"),
        };
        let make = move |to: &mut Contents| {
            if let Some(new) = args["look"].as_object() {
                known_look(new)?;
                let had = to.clip.extra.remove(LOOK);
                let mut look = had.and_then(|had| had.as_object().cloned()).unwrap_or_default();
                look.extend(new.clone());
                to.clip.extra.insert(LOOK.into(), look.into());
                if !cues && !file {
                    return Ok(json!({ "look": to.clip.extra[LOOK] }));
                }
            }
            if let Some(id) = scene.as_deref().filter(|id| to.clip.scene(id).is_none()) {
                return no_scene(&to.clip, id);
            }
            let first = chosen(to, None).map(|(language, _)| language.to_string());
            let language = language.or(first).unwrap_or_else(|| "en".into());
            let mut new = match arg_opt_str(&args, "file") {
                Some(file) => from_file(&root, file, &to.clip).map_err(ToolError::new)?,
                None => Vec::new(),
            };
            new.retain(|it| scene.as_ref().is_none_or(|scene| it.scene == *scene));
            for cue in args["cues"].as_array().into_iter().flatten() {
                let id = arg_opt_str(cue, "scene").or(scene.as_deref());
                let id = id.ok_or_else(|| {
                    ToolError::new("Say which `scene` each caption is in, by the scene's id.")
                })?;
                if scene.as_deref().is_some_and(|scene| scene != id) || to.clip.scene(id).is_none()
                {
                    return no_scene(&to.clip, id);
                }
                let (at, until) = (cue["at"].as_f64(), cue["until"].as_f64());
                let (at, until) = (at.unwrap_or_default(), until.unwrap_or_default());
                let text = arg_str(cue, "text")?.trim().to_string();
                if until <= at || text.is_empty() {
                    return err(format!(
                        "The caption at {at} s in `{id}` needs words, and an `until` after its `at`."
                    ));
                }
                let (scene, extra) = (id.to_string(), Extra::new());
                new.push(Caption { scene, at, until, text, check: true, extra });
            }
            put(to, &language, scene.as_deref(), new).map_err(ToolError::new)?;
            let mut out = json!({ "language": language, "captions": summary(to) });
            let problems = problems(to, None);
            if !problems.is_empty() {
                out["problems"] = json!(problems);
            }
            Ok(out)
        };
        Ok(ToolOutput::json(self.edit(engine, &path, work, make).await?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_letters_of_older_programs() {
        assert_eq!(decoded("café – 字".as_bytes()), "café – 字");
        assert_eq!(decoded("so \u{fffd}".as_bytes()), "so \u{fffd}");
        assert_eq!(decoded(b"It\x92s a caf\xe9"), "It’s a café");
        assert_eq!(decoded(b"\xff\xfeh\0i\0"), "hi");
        // One damaged letter leaves the others alone.
        let cut = ["él más".as_bytes(), b" \xc3"].concat();
        assert_eq!(decoded(&cut), "él más \u{fffd}");
    }
}
