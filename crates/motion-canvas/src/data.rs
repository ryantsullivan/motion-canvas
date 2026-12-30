//! What a scene's charts and diagrams read: the clip's rows and drawings, as the module `@data` that is
//! made for each scene and holds only the files that the scene's code names.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{Map, Value, json};

use crate::diagram;
use crate::live::Contents;
use crate::parts;
use crate::rows;
use crate::scene::read_picture;

/// The charts, numbers and diagrams that a scene can use. Made from `canvas/charts`.
pub const CHARTS: &str = "@chart";
const CHARTS_CODE: &str = include_str!("../js/charts.js");
/// What the charts read. A scene does not import it.
const DATA: &str = "@data";
/// Rows as a scene imports them to draw something of its own: `../data/days.csv`.
const ROWS: &str = "../data/";

/// The texts of a clip, by their paths in its folder.
pub type Files = BTreeMap<String, String>;

/// The folder in the clip's with the rows.
pub const FOLDER: &str = "data/";

/// The name of a file of rows that a scene imports.
pub fn rows_import(import: &str) -> Option<&str> {
    let name = import.strip_prefix(ROWS)?;
    (is_rows(&format!("{FOLDER}{name}"))).then_some(name)
}

/// Whether the file at `path` in the clip's folder can have rows.
pub fn is_rows(path: &str) -> bool {
    path.starts_with(FOLDER) && clip_model::file_kind(path).is_some()
}

/// Whether the code has this name in quotes, alone or at the end of a path.
fn names(source: &str, name: &str) -> bool {
    source.match_indices(name).any(|(at, _)| {
        let before = source[..at].chars().next_back();
        let after = source[at + name.len()..].chars().next();
        matches!(before, Some('"' | '\'' | '`' | '/')) && matches!(after, Some('"' | '\'' | '`'))
    })
}

/// The files of rows that a scene's code names, by their names.
pub fn rows_of<'a>(files: &'a Files, source: &str) -> Vec<(&'a str, &'a str)> {
    let files = files.iter().filter(|(path, _)| is_rows(path));
    let files = files.map(|(path, text)| (&path[FOLDER.len()..], &**text));
    files.filter(|(name, _)| names(source, name)).collect()
}

/// Every file of rows of the clip that can be read.
pub fn all_rows(contents: &Contents) -> BTreeMap<&str, Result<rows::Rows, String>> {
    let files = contents.files.iter().filter(|(path, _)| is_rows(path));
    files.map(|(path, text)| (&path[FOLDER.len()..], rows::read(path, text))).collect()
}

/// The names of the diagrams that a scene's code shows: `of="flow.svg"`.
fn diagrams_in(source: &str) -> Vec<String> {
    let quoted = source.split(['"', '\'', '`']);
    let mut out: Vec<String> = quoted
        .filter(|text| text.ends_with(".svg") && !text.starts_with('.'))
        .map(String::from)
        .collect();
    out.sort();
    out.dedup();
    out
}

/// The modules that a scene's code asks for beside the kit. Empty for one with no chart, no rows and no
/// drawing that scenes share.
/// The error is a sentence.
pub fn modules(
    source: &str,
    imports: &[&str],
    files: &Files,
    root: &Path,
    folder: &Path,
) -> Result<BTreeMap<String, String>, String> {
    let mut out = BTreeMap::new();
    for import in imports {
        if let Some(module) = parts::imported(import, files) {
            out.insert(import.to_string(), module?);
        }
    }
    let own: Vec<&str> =
        imports.iter().copied().filter(|name| rows_import(name).is_some()).collect();
    let charts = imports.contains(&CHARTS);
    if !charts && own.is_empty() {
        return Ok(out);
    }
    let mut tables = Map::new();
    for (name, text) in rows_of(files, source) {
        let rows = rows::read(name, text).map_err(|why| format!("`{FOLDER}{name}` {why}."))?;
        tables.insert(name.into(), rows.for_scene());
    }
    let mut drawings = Map::new();
    for name in diagrams_in(source).iter().filter(|_| charts) {
        let path = format!("media/{name}");
        // One that is not there may be other words in quotes. A `Diagram` of it says that it is missing.
        let Ok(bytes) = read_picture(root, folder, &path) else { continue };
        let text = String::from_utf8(bytes).map_err(|_| format!("`{path}` is not UTF-8 text."))?;
        let drawing = diagram::read(&text).map_err(|why| format!("`{path}` {why}."))?;
        drawings.insert(name.clone(), json!(drawing));
    }
    for import in own {
        let name = rows_import(import).unwrap_or_default();
        if !tables.contains_key(name) {
            return Err(format!("There are no rows `{FOLDER}{name}` in the clip's folder."));
        }
        out.insert(
            import.to_string(),
            format!(
                "import {{ tables }} from \"{DATA}\";\nexport default tables[{}];\n",
                json!(name)
            ),
        );
    }
    out.insert(DATA.into(), module(&tables, &drawings));
    if charts {
        out.insert(CHARTS.into(), CHARTS_CODE.into());
    }
    Ok(out)
}

fn module(tables: &Map<String, Value>, drawings: &Map<String, Value>) -> String {
    // As text that is parsed, since `__proto__` means something else in code than in JSON.
    let text = |of: &Map<String, Value>| {
        let text = json!(json!(of).to_string()).to_string();
        text.replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029")
    };
    format!(
        "const table = ({{ rows, columns, formats }}) =>\n  \
         Object.defineProperties(rows, {{ columns: {{ value: columns }}, formats: {{ value: formats ?? undefined }} }});\n\
         export const tables = Object.fromEntries(\n  \
         Object.entries(JSON.parse({})).map(([name, file]) => [name, table(file)]),\n);\n\
         export const drawings = JSON.parse({});\n",
        text(tables),
        text(drawings)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_files_that_code_names() {
        assert!(names("rows=\"days.csv\"", "days.csv"));
        assert!(names("from '../data/days.csv'", "days.csv"));
        assert!(!names("\"holidays.csv\" days.csv", "days.csv"));
        assert_eq!(diagrams_in("of=\"flow.svg\" '../media/a.svg' `flow.svg`"), ["flow.svg"]);
        assert_eq!(rows_import("../data/days.csv"), Some("days.csv"));
        assert_eq!(rows_import("../data/../x.csv"), None);
    }
}
