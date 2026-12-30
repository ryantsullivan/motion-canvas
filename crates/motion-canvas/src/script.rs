//! What is said in the scenes: Claude's tool for it, and what does not fit.

use std::sync::Arc;

use canvas_engine::tools::arg_str;
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use clip_model::{Clip, SCRIPT, narration, set_narration};
use serde_json::{Value, json};

use crate::edits::no_scene;
use crate::live::Contents;
use crate::module::{MotionModule, clip_path};
use crate::presence::Work;
use crate::tools::{err, path_schema};

/// How many words a person says in a second, when they are not in a hurry. The page counts with the same
/// (`canvas/src/narration.ts`).
const PACE: f64 = 2.5;

pub fn specs() -> Vec<ToolSpec> {
    vec![ToolSpec::new(
        "set_script",
        "Write what is said aloud in scenes, which is the narration that somebody records. Only the scenes you give change. People say about 2.5 words a second.",
        json!({
            "type": "object",
            "properties": {
                "path": path_schema(),
                "narration": {
                    "type": "object",
                    "additionalProperties": { "type": ["string", "null"] },
                    "description": "The words by the scene's id. Null for a scene in which nobody speaks."
                }
            },
            "required": ["path", "narration"]
        }),
    )]
}

impl MotionModule {
    pub(crate) async fn set_script(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let given = args["narration"].as_object().cloned().unwrap_or_default();
        if given.is_empty() {
            return err("Give the words in `narration`, by the ids of their scenes.");
        }
        let only = given.keys().next().filter(|_| given.len() == 1).cloned();
        let work = move |clip: &Clip| match only.and_then(|id| clip.scene(&id)) {
            Some(scene) => Work::on_scene("Writing the narration of", &scene.id, &scene.name),
            None => Work::on_clip("Writing the script"),
        };
        let make = move |to: &mut Contents| {
            for (id, words) in &given {
                if to.clip.scene(id).is_none() {
                    return no_scene(&to.clip, id);
                }
                say(to, id, words.as_str().unwrap_or_default());
            }
            Ok(Value::Null)
        };
        self.edit(engine, &path, work, make).await?;
        Ok(ToolOutput::json(self.outline(engine, &path).await?))
    }
}

/// Change what is said in a scene. A script without words has no file.
pub(crate) fn say(to: &mut Contents, scene: &str, words: &str) {
    let order: Vec<&str> = to.clip.scenes.iter().map(|scene| &*scene.id).collect();
    let was = to.files.get(SCRIPT).map_or("", String::as_str);
    let now = set_narration(was, scene, words, &order);
    match now.is_empty() {
        true => drop(to.files.remove(SCRIPT)),
        false => drop(to.files.insert(SCRIPT.into(), now)),
    }
}

/// About how many words a text has, also in languages that put no spaces between them.
fn words(text: &str) -> f64 {
    let unspaced = |c: &char| {
        // Kana and Chinese characters, of which a word has one or two.
        matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}')
    };
    let inside = |c: char| c.is_alphanumeric() || "'’.,".contains(c);
    let of_run = |run: &str| {
        let signs = run.chars().filter(unspaced).count();
        let other = run.chars().any(|c| c.is_alphanumeric() && !unspaced(&c));
        signs as f64 / 1.6 + f64::from(u8::from(other))
    };
    text.split(|c| !inside(c)).map(of_run).sum()
}

/// How long it takes to say something.
pub(crate) fn seconds_to_say(text: &str) -> f64 {
    words(text) / PACE
}

/// Narration that takes longer to say than its scene plays, as sentences.
pub(crate) fn findings(contents: &Contents) -> Vec<String> {
    let script = contents.files.get(SCRIPT).map_or("", String::as_str);
    // How long it takes is only a guess until someone has said it.
    let spoken = |id: &str| {
        contents.clip.audio.iter().any(|cue| {
            let of = cue.extra.get("scene").and_then(Value::as_str);
            cue.kind == "narration" && !cue.muted && of == Some(id)
        })
    };
    let scenes = contents.clip.scenes.iter().filter(|scene| !scene.hidden && !spoken(&scene.id));
    let long = scenes.filter_map(|scene| {
        let needs = seconds_to_say(&narration(script, &scene.id)?);
        (needs > scene.seconds).then(|| {
            format!(
                "The narration of `{}` takes about {needs:.0} seconds to say, and the scene plays {}. Shorten the words or make the scene longer.",
                scene.id, scene.seconds
            )
        })
    });
    long.collect()
}

#[cfg(test)]
mod tests {
    use super::words;

    #[test]
    fn counts_words_with_and_without_spaces() {
        assert_eq!(words("Access on day-one, it's 3.5 days. – Now!"), 8.0);
        assert_eq!(words(" \n"), 0.0);
        assert!((4.0..8.0).contains(&words("新しい社員は十五日待つ")));
    }
}
