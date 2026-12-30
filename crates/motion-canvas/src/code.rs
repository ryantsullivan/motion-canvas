//! A scene's code, as the shared compiler reads and edits it.

use std::collections::BTreeMap;
use std::panic::{AssertUnwindSafe, catch_unwind};

use canvas_tsx::{CompileOptions, Compiled, Copied, Edit, EditError, Edited, Element};
use clip_model::{code_file, part_file};
use serde_json::{Value, json};

use crate::scene::wrong_import;

const CRASHED: &str =
    "The compiler could not work this code out. Write it another way, a part at a time.";

/// A crash on one odd source is that source's problem, not the engine's.
fn caught<T>(work: impl FnOnce() -> T) -> Result<T, String> {
    catch_unwind(AssertUnwindSafe(work)).map_err(|_| CRASHED.to_string())
}

/// Every element of a scene's code, in source order.
pub fn outline(scene: &str, source: &str) -> Result<Vec<Element>, String> {
    caught(|| canvas_tsx::outline(&code_file(scene), source))?.map_err(|errors| errors.to_string())
}

/// The elements with what Claude needs to name one.
///
/// `fixed` is true for an id that is written in the code. Only such an id can have a track, since
/// one that is worked out changes when something is added before its element.
pub fn elements(scene: &str, source: &str) -> Result<Vec<Value>, String> {
    let describe = |e: Element| {
        let mut out = json!({ "id": e.id, "name": e.name, "line": e.line, "fixed": e.pinned });
        if !e.texts.is_empty() {
            out["text"] = json!(e.texts.join(" … "));
        }
        if e.texts.len() > 1 {
            out["runs"] = json!(e.texts);
        }
        if e.repeated {
            out["repeated"] = json!(true);
        }
        out
    };
    Ok(outline(scene, source)?.into_iter().map(describe).collect())
}

/// Compile a scene's code, or say what stops it.
pub fn compile(scene: &str, source: &str) -> Result<Compiled, String> {
    let options = CompileOptions { source_map: false, ..Default::default() };
    caught(|| canvas_tsx::compile(&code_file(scene), source, &options))?
        .map_err(|errors| errors.to_string())
}

/// Compile a drawing that scenes share. Its elements get no ids, since they are none of a scene's.
pub fn compile_part(part: &str, source: &str) -> Result<Compiled, String> {
    let options = CompileOptions { ids: false, source_map: false, ..Default::default() };
    caught(|| canvas_tsx::compile(&part_file(part), source, &options))?
        .map_err(|errors| errors.to_string())
}

/// Where a scene's code depends on more than its time: the line, and why. Nothing for code that does not
/// compile, which is told elsewhere.
pub fn timeless(file: &str, source: &str) -> Vec<(usize, String)> {
    let found = caught(|| canvas_tsx::timeless(file, source)).ok().and_then(Result::ok);
    found.unwrap_or_default().into_iter().map(|each| (each.line, each.message)).collect()
}

/// What stops a scene's code from being drawn, or nothing.
pub fn problem(scene: &str, source: &str) -> Option<String> {
    match compile(scene, source) {
        Ok(compiled) => unusable(&compiled),
        Err(why) => Some(why),
    }
}

/// What code that compiles asks for and cannot have.
pub fn unusable(compiled: &Compiled) -> Option<String> {
    if !compiled.exports.iter().any(|name| name == "default") {
        return Some("It has no default export. Export the component that draws the scene.".into());
    }
    compiled.imports.iter().find_map(|import| {
        let wrong = wrong_import(import.from.as_deref())?;
        Some(format!("Line {}: {wrong}", import.line))
    })
}

fn crashed<T>(why: String) -> Result<T, EditError> {
    Err(EditError::Refused(canvas_tsx::Refusal {
        edit: 0,
        id: None,
        reason: canvas_tsx::Reason::Unproven,
        message: why,
        suggest: true,
    }))
}

/// Edit a scene's code through its syntax tree. All of the edits are made, or none.
pub fn edit(scene: &str, source: &str, edits: &[Edit]) -> Result<Edited, EditError> {
    caught(|| canvas_tsx::apply_edits(&code_file(scene), source, edits)).unwrap_or_else(crashed)
}

/// Elements of a scene's code as the code `into` can take them.
pub fn copy(scene: &str, source: &str, ids: &[String], into: &str) -> Result<Copied, EditError> {
    let copied = caught(|| canvas_tsx::copy_elements(&code_file(scene), source, ids, into));
    copied.unwrap_or_else(crashed).map_err(|why| match why {
        EditError::Refused(mut why) if why.reason == canvas_tsx::Reason::Scope => {
            why.message = "The scene works this out, so it cannot be copied by itself. Copy the whole scene, or ask the AI to bring it over.".into();
            EditError::Refused(why)
        }
        why => why,
    })
}

/// The ids that the elements of `seen` have in `source`. One that is gone is left out.
pub fn follow(scene: &str, seen: &str, source: &str) -> BTreeMap<String, String> {
    let ids = caught(|| canvas_tsx::follow_ids(&code_file(scene), seen, source));
    ids.ok().and_then(Result::ok).unwrap_or_default()
}

/// Edit code whose elements are named as they were in `seen`, which someone has changed since. An edit of
/// an element that is gone, or that could be any of several, is refused.
pub fn edit_since(
    scene: &str,
    seen: &str,
    source: &str,
    mut edits: Vec<Edit>,
) -> Result<Edited, EditError> {
    let now = follow(scene, seen, source);
    let gone = |edit, id: &str| {
        EditError::Refused(canvas_tsx::Refusal {
            edit,
            id: Some(id.to_string()),
            reason: canvas_tsx::Reason::Unproven,
            message:
                "Someone else changed this part of the scene meanwhile, so nothing was changed."
                    .into(),
            suggest: false,
        })
    };
    for (index, edit) in edits.iter_mut().enumerate() {
        // Of the edits that the page makes, only an import is about no element. One that moves stays with
        // the element around it.
        if let Edit::Group { ids, .. } = edit {
            for id in ids {
                *id = now.get(id).ok_or_else(|| gone(index, id))?.clone();
            }
            continue;
        }
        let (Edit::SetText { id, .. }
        | Edit::SetProp { id, .. }
        | Edit::SetName { id, .. }
        | Edit::Move { id, .. }
        | Edit::Pin { id, .. }
        | Edit::Duplicate { id, .. }
        | Edit::Insert { parent: id, .. }
        | Edit::Ungroup { id, .. }
        | Edit::Remove { id }) = edit
        else {
            continue;
        };
        *id = now.get(id).ok_or_else(|| gone(index, id))?.clone();
    }
    let mut edited = edit(scene, source, &edits)?;
    let then = now.into_iter().filter_map(|(was, id)| Some((was, edited.ids.get(&id)?.clone())));
    edited.ids = then.collect();
    Ok(edited)
}

/// The elements that two versions of a scene's code draw differently, by the ids of the new one.
pub fn touched(scene: &str, from: &str, to: &str) -> Vec<String> {
    let (Ok(was), Ok(now)) = (outline(scene, from), outline(scene, to)) else {
        return Vec::new();
    };
    // Where it is in the file says nothing about what it looks like.
    let plain = |e: &Element| Element { line: 0, column: 0, pinned: false, ..e.clone() };
    let was: Vec<_> = was.iter().map(plain).collect();
    let new = now.iter().filter(|e| !was.contains(&plain(e)));
    new.map(|e| e.id.clone()).collect()
}

/// Whether two sources differ only in the ids that their elements were given, which nobody can see.
pub fn same_but_ids(a: &str, b: &str) -> bool {
    let bare = |source: &str| {
        let mut parts = source.split(" data-dc-id=\"");
        let mut out = parts.next().unwrap_or_default().to_string();
        for part in parts {
            out.push_str(part.split_once('"').map_or(part, |(_, rest)| rest));
        }
        out
    };
    bare(a) == bare(b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_edit_finds_its_element_after_someone_else_changed_the_code() {
        let scene = |inside: &str| {
            format!(
                "export default function S() {{\n  return (\n    <svg>\n{inside}    </svg>\n  );\n}}\n"
            )
        };
        let seen = scene("      <text>One</text>\n      <text>Two</text>\n");
        let now = scene("      <text>New</text>\n      <text>One</text>\n      <text>Two</text>\n");
        let two = outline("s", &seen).unwrap().last().unwrap().id.clone();
        let set = |id: &str| vec![Edit::SetText { id: id.into(), text: "2".into(), run: None }];
        let edited = edit_since("s", &seen, &now, set(&two)).unwrap();
        assert!(
            edited.source.contains("<text>One</text>\n      <text>2</text>"),
            "{}",
            edited.source
        );
        assert_eq!(edited.ids[&two], outline("s", &edited.source).unwrap().last().unwrap().id);
        let all: Vec<String> = outline("s", &seen).unwrap().into_iter().map(|e| e.id).collect();
        let group = Edit::Group {
            ids: all[1..].to_vec(),
            style: serde_json::Map::new(),
            tag: Some(canvas_tsx::GroupTag::G),
            name: Some("both".into()),
        };
        let edited = edit_since("s", &seen, &now, vec![group]).unwrap().source;
        assert!(edited.find("New").unwrap() < edited.find("both").unwrap(), "{edited}");
        let gone = scene("      <rect />\n");
        assert!(edit_since("s", &seen, &gone, set(&two)).is_err());
    }
}
