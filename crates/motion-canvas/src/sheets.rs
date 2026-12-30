//! Rows that were copied from a range that a workbook publishes. The clip keeps its copy, so it never
//! changes by itself: this says when the workbook has newer rows.

use std::path::Path;

use canvas_engine::docs::is_project_path;

use crate::rows::{self, Rows};
use crate::store::inside;

/// What the workbook publishes now, when it is not what `rows` were copied from: the text of the file,
/// or why it cannot be had. `None` when they are the same, or were not copied from a workbook.
pub fn newer(root: &Path, rows: &Rows) -> Option<Result<String, String>> {
    let source = rows.source.as_ref()?;
    let path = format!("{}/publish/{}.json", source.workbook, source.name);
    let file = root.join(&path);
    if !is_project_path(&path) || !inside(root, &file) {
        return Some(Err(format!("`{path}` is not in this project")));
    }
    let small = std::fs::metadata(&file).is_ok_and(|meta| meta.len() <= clip_model::LARGEST);
    let text = small.then(|| std::fs::read_to_string(&file).ok()).flatten();
    let Some(text) = text else {
        return Some(Err(format!("`{path}` is not there any more")));
    };
    match rows::read("range.json", &text) {
        Err(why) => Some(Err(format!("`{path}` {why}"))),
        Ok(now) if now.source.as_ref().is_some_and(|now| now.hash == source.hash) => None,
        Ok(_) => Some(Ok(text)),
    }
}

/// The same as a sentence for Claude.
pub fn changed(root: &Path, file: &str, rows: &Rows) -> Option<String> {
    let source = rows.source.as_ref()?;
    Some(match newer(root, rows)? {
        Ok(_) => format!(
            "The workbook `{0}` has newer numbers than `data/{file}`. Ask the person, and copy them with bind_data `from` `{0}/publish/{1}.json`.",
            source.workbook, source.name
        ),
        Err(why) => format!("`data/{file}` was copied from a workbook, and {why}."),
    })
}

/// The same for a list that the person sees too. Claude knows from the tool's description what to do.
pub fn told(root: &Path, file: &str, rows: &Rows) -> Option<String> {
    let source = rows.source.as_ref()?;
    Some(match newer(root, rows)? {
        Ok(_) => format!(
            "The workbook `{}` has newer numbers than `data/{file}` of this clip.",
            source.workbook
        ),
        Err(why) => format!("`data/{file}` was copied from a workbook, and {why}."),
    })
}
