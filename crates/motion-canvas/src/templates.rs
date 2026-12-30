//! The clips a new one can start from. They are ordinary clip folders in `templates/`, which ships with
//! the plugin, and `templates.json` there names them. Their words and figures are made up.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::LazyLock;

use canvas_engine::ToolError;
use clip_model::{SCRIPT, code_file, narration};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::data::FOLDER;
use crate::kit::Kits;
use crate::live::Contents;
use crate::module::MotionModule;
use crate::store::read_folder;
use crate::text::version;

/// The field of `clip.json` with the template a clip started from, and what was made up in it.
pub const FIELD: &str = "template";

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Template {
    pub id: String,
    pub name: String,
    /// What it is for, in a sentence.
    pub about: String,
    /// The scene whose picture stands for it.
    pub cover: String,
}

#[derive(Deserialize)]
struct Index {
    templates: Vec<Template>,
}

/// Every template, in the order they are offered.
pub fn all() -> &'static [Template] {
    static ALL: LazyLock<Vec<Template>> = LazyLock::new(|| {
        let index = include_str!("../../../templates/templates.json");
        serde_json::from_str::<Index>(index).expect("templates.json is valid").templates
    });
    &ALL
}

/// The `template` of new_clip, with what each one is for.
pub(crate) fn schema() -> Value {
    let ids: Vec<&str> = all().iter().map(|t| &*t.id).collect();
    let about: Vec<String> = all().iter().map(|t| format!("`{}`: {}", t.id, t.about)).collect();
    json!({
        "enum": ids,
        "description": format!(
            "Start from a finished clip in place of `scenes` and `shape`. It is 16:9, and its words and figures are made up, so every scene has to be rewritten. {}",
            about.join(" ")
        ),
    })
}

/// The folder that holds them: beside the starter kit's, in the plugin and in the repository.
fn folder(kits: &Kits) -> Option<PathBuf> {
    Some(kits.starter.as_ref()?.parent()?.parent()?.join("templates"))
}

/// Read a template as the clip that it is.
pub fn read(kits: &Kits, id: &str) -> Result<Contents, String> {
    let missing = || format!("There is no template `{id}`.");
    if !all().iter().any(|template| template.id == id) {
        return Err(missing());
    }
    let (contents, problems) = read_folder(&folder(kits).ok_or_else(missing)?, id, None);
    match (contents, problems.first()) {
        (Some(contents), None) => Ok(contents),
        (_, Some(why)) => Err(format!("The template `{id}` cannot be read: {why}.")),
        (None, None) => Err(missing()),
    }
}

/// The template as a clip of the person's own, with the title they gave it. It keeps the versions of
/// what is made up in it, so that this can be told later, also when the template has changed since.
pub(crate) fn begin(mut from: Contents, id: &str, title: &str) -> Contents {
    let made_up: BTreeSet<String> =
        parts(&from).into_iter().map(|(_, text)| version(&text)).collect();
    if let Some(script) = from.files.get_mut(SCRIPT) {
        // Its own title is the script's first line.
        if let Some(rest) = script.strip_prefix(&format!("# {}", from.clip.title)) {
            *script = format!("# {title}{rest}");
        }
    }
    from.clip.title = title.into();
    from.clip.extra.insert(FIELD.into(), json!({ "id": id, "madeUp": made_up }));
    from
}

/// A part of a clip that a template fills with something made up.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Part {
    Claim,
    /// The rows in a file.
    Rows(String),
    /// Of a scene, by its id.
    Drawing(String),
    Words(String),
    Narration(String),
}

fn parts(contents: &Contents) -> Vec<(Part, String)> {
    let mut out = vec![(Part::Claim, contents.clip.claim.clone())];
    for (file, text) in &contents.files {
        if file.starts_with(FOLDER) {
            out.push((Part::Rows(file.clone()), text.clone()));
        }
    }
    let script = contents.files.get(SCRIPT).map_or("", |script| &**script);
    for scene in &contents.clip.scenes {
        let id = &scene.id;
        let code = contents.files.get(&code_file(id)).cloned().unwrap_or_default();
        out.push((Part::Drawing(id.clone()), code));
        out.push((Part::Words(id.clone()), scene.words.clone()));
        out.push((Part::Narration(id.clone()), narration(script, id).unwrap_or_default()));
    }
    out.retain(|(_, text)| !text.trim().is_empty());
    out
}

/// What a clip still has as its template made it up.
pub(crate) fn untouched(contents: &Contents) -> Vec<Part> {
    let made_up = contents.clip.extra.get(FIELD).and_then(|from| from["madeUp"].as_array());
    let Some(made_up) = made_up else { return Vec::new() };
    let made_up: BTreeSet<&str> = made_up.iter().filter_map(Value::as_str).collect();
    let parts = parts(contents).into_iter();
    parts.filter(|(_, text)| made_up.contains(&*version(text))).map(|(part, _)| part).collect()
}

/// The rows that a new chart on the canvas comes with, by their kind.
const STARTERS: &str = include_str!("../../../canvas/src/starter-rows.json");

/// Whether the rows in `data/<file>` are still those of a template, or of a chart that is new.
pub(crate) fn made_up_rows(contents: &Contents, file: &str) -> bool {
    let path = format!("{FOLDER}{file}");
    let starters: BTreeMap<String, String> = serde_json::from_str(STARTERS).expect("valid rows");
    contents.files.get(&path).is_some_and(|rows| starters.values().any(|own| own == rows))
        || untouched(contents).contains(&Part::Rows(path))
}

/// The same in sentences, each with its scene when it is about one, and the file
/// when it is about rows.
pub(crate) fn findings(contents: &Contents) -> Vec<(String, Option<String>, String)> {
    let mut out = Vec::new();
    let mut scenes: Vec<(String, Vec<&str>)> = Vec::new();
    for part in untouched(contents) {
        let (scene, what) = match part {
            Part::Claim => {
                let message = "The one thing the clip says came with the template and is made up.";
                out.push((String::new(), None, message.into()));
                continue;
            }
            Part::Rows(file) => {
                let message =
                    format!("The rows in `{file}` came with the template and are made up.");
                out.push((String::new(), Some(file), message));
                continue;
            }
            Part::Drawing(scene) => (scene, "drawing"),
            Part::Words(scene) => (scene, "words on the card"),
            Part::Narration(scene) => (scene, "narration"),
        };
        match scenes.iter_mut().find(|(id, _)| *id == scene) {
            Some((_, whats)) => whats.push(what),
            None => scenes.push((scene, vec![what])),
        }
    }
    out.extend(scenes.into_iter().map(|(scene, what)| {
        // The words on the card are several, also alone.
        let (come, are) = match &what[..] {
            [one] if !one.starts_with("words") => ("comes", "is"),
            _ => ("come", "are"),
        };
        let what = match &what[..] {
            [first @ .., last] if !first.is_empty() => format!("{} and the {last}", first.join(", the ")),
            _ => what.concat(),
        };
        let message = format!(
            "In the scene `{scene}`, the {what} still {come} from the template and {are} made up. Put your own in place."
        );
        (scene, None, message)
    }));
    out
}

/// The templates for the page, each with its scenes.
pub(crate) fn list(kits: &Kits) -> Value {
    let templates = all().iter().filter_map(|template| {
        // One that cannot be read is not offered.
        let clip = read(kits, &template.id).ok()?.clip;
        let mut out = json!(template);
        out["seconds"] = json!(clip.millis() as f64 / 1000.0);
        let scenes = clip.scenes.iter();
        out["scenes"] =
            scenes.map(|s| json!({ "id": s.id, "name": s.name, "words": s.words })).collect();
        Some(out)
    });
    json!({ "templates": templates.collect::<Vec<_>>() })
}

impl MotionModule {
    /// The template with the look that a new clip gets here.
    pub(crate) fn template(&self, id: &str) -> Result<Contents, ToolError> {
        let mut contents = read(&self.kits, id).map_err(ToolError::new)?;
        contents.clip.kit = self.kits.default_id();
        Ok(contents)
    }
}
