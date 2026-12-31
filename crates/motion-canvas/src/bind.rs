//! Claude's tools that connect a scene with rows and with diagrams of other canvases: `bind_data` and
//! `place_diagram`. Both leave what they do not name as it is.

use std::path::Path;
use std::sync::Arc;

use canvas_engine::docs::{is_project_path, write_atomic};
use canvas_engine::embed::EmbedRef;
use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::yrs::Transact;
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use canvas_tsx::{Edit, Element, Setting};
use clip_model::code_file;
use serde_json::{Map, Value, json};

use crate::check::chart_problems;
use crate::data::{CHARTS, FOLDER, is_rows, rows_of};
use crate::diagram::{self, Drawing};
use crate::edits::{merge, on_scene, refused, source_of};
use crate::history::CLAUDE;
use crate::live::Contents;
use crate::module::{MotionModule, clip_path};
use crate::presence::Work;
use crate::rows::{self, Change, Rows};
use crate::scene::read_picture;
use crate::store::inside;
use crate::suggest::Landing;
use crate::text::version;
use crate::timeline::{self, PART_BY_PART, TRACKS};
use crate::tools::{blocking, err, path_schema};
use crate::{code, sheets};

/// The charts of `@chart` that read rows.
pub const READERS: [&str; 8] = [
    "BarChart",
    "LineChart",
    "AreaChart",
    "Waterfall",
    "Donut",
    "CountUp",
    "DataTable",
    "ValueStrip",
];
pub const DIAGRAM: &str = "Diagram";

/// The most rows that an answer shows.
const SHOWN: usize = 8;
/// How long the camera takes to a part, and how much of the frame the part fills, when a call does not
/// say.
const TRAVEL: f64 = 0.8;
const FILLS: f64 = 0.45;
const CLOSEST: f64 = 4.0;

pub fn specs() -> Vec<ToolSpec> {
    let scene = json!({ "type": "string", "description": "The scene's id." });
    vec![
        ToolSpec::new(
            "bind_data",
            "Connect numbers with the clip. Put rows into the clip's `data/` folder (`csv`, `json`, or `from` a file of the project, such as a range that a workbook publishes in `<name>.sheet/publish/`), change single cells with `set`, and make a chart of a scene read them: a new one of `chart`, or the one with the id `element`. Every chart that reads the rows changes with them.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "file": { "type": "string", "description": "The file in `data/`, such as `days.csv`. Its name goes in a chart's `rows`." },
                    "csv": { "type": "string", "description": "The whole file as CSV, with the names of the columns first. Write numbers as they should show: $1,200 or 12%." },
                    "json": { "description": "The whole file as a list of objects, or a list of lists with the names first." },
                    "from": { "type": "string", "description": "A CSV or JSON file of the project to copy." },
                    "set": {
                        "type": "array",
                        "description": "Cells of a CSV file to change, and nothing else.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "row": { "type": ["string", "integer"], "description": "What the row has in its first column, or its place from 0." },
                                "column": { "type": "string" },
                                "value": { "type": ["string", "number", "null"] }
                            },
                            "required": ["row", "column", "value"]
                        }
                    },
                    "scene": scene.clone(),
                    "element": { "type": "string", "description": "The id of the chart. For a new one, the id it gets." },
                    "chart": { "enum": READERS, "description": "The kind of a new chart." },
                    "props": { "type": "object", "description": "What the chart shows: `label` and `value` (columns; `value` can be a list for all but Donut, Waterfall and CountUp), `pick` (the one the scene is about), `states` (a list of { rows, label, value } that it changes between with `--state` on its track), `x`, `y`, `width`, `height`, and `size` of its words. BarChart: `stacked`, `direction`. Waterfall: `totals`. CountUp: `row`, `before`, `after`, `fill` for its color, and no `width` or `height`: `x` is its middle and `y` the line that it stands on. ValueStrip: `row`. DataTable: `columns`. Null takes one away." }
                },
                "required": ["path", "file"]
            }),
        ),
        ToolSpec::new(
            "place_diagram",
            "Put a diagram of another canvas on a scene, in the clip's own look: its boxes come one by one, and each connector draws itself. Give `from`, an SVG file of the project (a doc keeps its diagrams in `<name>.canvas/diagrams/`), or `embed`. Answers with its parts and where each is on the frame. `focus` moves the camera from part to part.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "scene": scene,
                    "from": { "type": "string", "description": "An SVG file, relative to the project." },
                    "embed": {
                        "type": "object",
                        "properties": {
                            "kind": { "type": "string", "description": "The canvas: doc, design, sheet or deck." },
                            "src": { "type": "string" },
                            "view": { "type": "string" }
                        },
                        "required": ["kind", "src"]
                    },
                    "file": { "type": "string", "description": "What it is called in the clip's `media/`, such as `flow.svg`. As it is called now when missing. Alone, one that is there already." },
                    "replace": { "type": "boolean", "description": "Write over a different file of that name." },
                    "element": { "type": "string", "description": "The id of the diagram on the scene. Made from the file's name when missing." },
                    "props": { "type": "object", "description": "`x`, `y`, `width`, `height`, `pick` (parts that the others step back for), and `colors`: `own` keeps the colours of the file." },
                    "focus": {
                        "type": "array",
                        "description": "Where the camera goes, in time order. It takes the place of the camera's keyframes.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "part": { "type": "string", "description": "The id of a part. The whole frame when missing." },
                                "at": { "type": "number", "minimum": 0, "description": "When the camera starts to move, in seconds." },
                                "dur": { "type": "number", "exclusiveMinimum": 0 },
                                "zoom": { "type": "number", "exclusiveMinimum": 0 }
                            },
                            "required": ["at"]
                        }
                    }
                },
                "required": ["path", "scene"]
            }),
        ),
    ]
}

/// Read a text file of the project that a call names.
fn read_file(root: &Path, path: &str, endings: &[&str]) -> Result<String, String> {
    let file = root.join(path);
    let right = path.rsplit_once('.').is_some_and(|(_, end)| endings.contains(&end));
    if !is_project_path(path) || !inside(root, &file) {
        return Err(format!("`{path}` is not in the project."));
    }
    if !right {
        return Err(format!("`{path}` must end in .{}.", endings.join(" or .")));
    }
    match std::fs::metadata(&file) {
        Ok(meta) if meta.len() > clip_model::LARGEST => {
            return Err(format!("`{path}` is larger than 1 MB, the most a clip reads."));
        }
        Ok(_) => {}
        Err(_) => return Err(format!("There is no file `{path}` in the project.")),
    }
    std::fs::read_to_string(&file).map_err(|_| format!("`{path}` is not UTF-8 text."))
}

/// The props of a new element as JSX.
fn jsx(tag: &str, id: &str, props: &Map<String, Value>) -> String {
    let mut out = format!("<{tag} data-dc-id={}", json!(id));
    for (name, value) in props.iter().filter(|(_, value)| !value.is_null()) {
        let plain = |text: &str| !text.contains(['"', '&', '\\', '{', '\n']);
        out += &match value {
            Value::String(text) if plain(text) => format!(" {name}=\"{text}\""),
            Value::Bool(true) => format!(" {name}"),
            value => format!(" {name}={{{value}}}"),
        };
    }
    out + " />"
}

/// What is asked of one element of `@chart`.
struct Placed<'a> {
    scene: &'a str,
    /// Its id, and the kind it gets when it is new.
    id: &'a str,
    tag: Option<&'a str>,
    props: Map<String, Value>,
    /// The entrance of a new one.
    enter: Value,
}

/// Change the element, or add it to the scene with its entrance.
fn place(to: &mut Contents, of: Placed) -> Result<(), ToolError> {
    let Placed { scene, id, tag, props, enter } = of;
    if let Some(name) = props.keys().find(|name| !is_name(name)) {
        return err(format!("`{name}` cannot be the name of a prop."));
    }
    let source = source_of(to, scene)?;
    let elements = code::outline(scene, source).map_err(ToolError::new)?;
    let there = elements.iter().find(|element| element.id == id);
    let edits = match (there, tag) {
        (Some(element), tag) => {
            let known = element.name == DIAGRAM || READERS.contains(&&*element.name);
            if !known || tag.is_some_and(|tag| tag != element.name) {
                return err(format!(
                    "`{id}` is there already and is a `{}`. Give another `element`, or change the code with write_scene.",
                    element.name
                ));
            }
            let set = |(name, value)| Edit::SetProp { id: id.into(), name, value };
            props.into_iter().map(set).collect::<Vec<_>>()
        }
        (None, None) => {
            return err(format!(
                "The scene `{scene}` has no element `{id}`. To add a chart there, say which with `chart`."
            ));
        }
        (None, Some(tag)) => {
            // On top of what the scene draws, in the element around all of it.
            let whole = elements.iter().find(|e| {
                e.parent.is_none() && e.component.is_none() && matches!(&*e.name, "g" | "svg")
            });
            let Some(whole) = whole else {
                return err(format!(
                    "The scene `{scene}` has no `<g>` around what it draws, so nothing can be added to it. Write the chart into its code with write_scene."
                ));
            };
            // After all others. What a loop or a condition draws can count here and not for the edit, so
            // the last place is the first one that is there.
            let most = elements.iter().filter(|e| e.parent.as_ref() == Some(&whole.id)).count();
            let at = |index| {
                vec![
                    Edit::Import { from: CHARTS.into(), name: Some(tag.into()), local: tag.into() },
                    Edit::Insert { parent: whole.id.clone(), index, jsx: jsx(tag, id, &props) },
                ]
            };
            let there = |index: &usize| code::edit(scene, source, &at(*index)).is_ok();
            at((0..=most).rev().find(there).unwrap_or(0))
        }
    };
    let new = there.is_none();
    if !edits.is_empty() {
        let edited = code::edit(scene, source, &edits).map_err(refused)?.source;
        let edited = if new { on_top(scene, &edited, id) } else { edited };
        to.files.insert(code_file(scene), edited);
    }
    if new {
        let timeline = to.timelines.entry(scene.into()).or_insert_with(timeline::empty);
        if !timeline[TRACKS][id]["enter"].is_object() {
            merge(&mut timeline[TRACKS], id, &json!({ "enter": enter }));
        }
    }
    Ok(())
}

/// An edit adds an element after those that are written straight in the group. This moves it behind a
/// loop or a condition that comes after them, which would be drawn over it.
fn on_top(scene: &str, source: &str, id: &str) -> String {
    let outline = |source: &str| code::outline(scene, source).unwrap_or_default();
    /// Whether it is the last thing of its group, whatever draws the others.
    fn last(elements: &[Element], id: &str) -> bool {
        let Some(n) = elements.iter().position(|e| e.id == id) else { return false };
        elements[n].direct && elements[n + 1..].iter().all(|e| e.parent != elements[n].parent)
    }
    let elements = outline(source);
    let Some(own) = elements.iter().find(|e| e.id == id).filter(|_| !last(&elements, id)) else {
        return source.into();
    };
    let start = source.split_inclusive('\n').take(own.line - 1).map(str::len).sum::<usize>();
    let Some(from) = source[start..].find(&format!("<{} ", own.name)).map(|at| start + at) else {
        return source.into();
    };
    let Some(to) = source[from..].find("/>").map(|at| from + at + 2) else {
        return source.into();
    };
    // It goes with the space before it, so that it keeps a line of its own.
    let from = source[..from].trim_end().len();
    // The end of the group is the last tag that keeps it in there: one before may end what a loop draws.
    for (at, _) in source[to..].rmatch_indices("</") {
        let end = to + source[to..to + at].trim_end().len();
        let (chart, between) = (&source[from..to], &source[to..end]);
        let moved = format!("{}{between}{chart}{}", &source[..from], &source[end..]);
        let now = outline(&moved);
        let parent = now.iter().find(|e| e.id == id).and_then(|e| e.parent.clone());
        if now.len() == elements.len() && last(&now, id) && parent == own.parent {
            return moved;
        }
    }
    source.into()
}

fn is_name(name: &str) -> bool {
    !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// The changes of `set` as changes of the file.
fn set_cells(text: &str, cells: &[Value]) -> Result<String, ToolError> {
    let mut out = text.to_string();
    for cell in cells {
        let all = rows::written(&out);
        let head = rows::unique(all.first().cloned().unwrap_or_default());
        let name = arg_str(cell, "column")?;
        let Some(column) = head.iter().position(|head| head == name) else {
            return err(format!("The rows have no column `{name}`. They have {}.", ticked(&head)));
        };
        let names: Vec<String> =
            all.iter().skip(1).filter_map(|row| row.first().cloned()).collect();
        let row = match &cell["row"] {
            Value::Number(n) => n.as_u64().map(|n| n as usize),
            row => names.iter().position(|name| row == name),
        };
        let Some(row) = row.filter(|row| *row < names.len()) else {
            return err(format!(
                "There is no row `{}`. The rows are {}.",
                rows::plain_text(&cell["row"]),
                ticked(&names)
            ));
        };
        let change = Change::Set { row: Some(row), column, text: rows::plain_text(&cell["value"]) };
        out = rows::change(&out, &change).map_err(ToolError::new)?;
    }
    Ok(out)
}

pub(crate) fn ticked<T: AsRef<str>>(names: &[T]) -> String {
    let all: Vec<_> = names.iter().map(|name| format!("`{}`", name.as_ref())).collect();
    if all.is_empty() { "none".into() } else { all.join(", ") }
}

fn described(file: &str, rows: &Rows) -> Value {
    let mut out = json!({
        "file": format!("{FOLDER}{file}"),
        "columns": rows.columns,
        "count": rows.cells.len(),
        "rows": rows.objects().into_iter().take(SHOWN).collect::<Vec<_>>(),
    });
    if let Some(source) = &rows.source {
        out["source"] = json!(source);
    }
    out
}

impl MotionModule {
    pub(crate) async fn bind_data(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let given = arg_str(args, "file")?;
        let file = given.strip_prefix(FOLDER).unwrap_or(given).to_string();
        let at = format!("{FOLDER}{file}");
        if !is_rows(&at) {
            return err(format!(
                "`{file}` cannot hold rows. Name it with letters, digits, dots, hyphens and underscores, ending in .csv or .json."
            ));
        }
        let from = arg_opt_str(args, "from");
        let whole = [args["csv"].is_string(), !args["json"].is_null(), from.is_some()];
        if whole.iter().filter(|given| **given).count() > 1 {
            return err("Give the rows once: `csv`, `json` or `from`.");
        }
        let text = match (from, args["csv"].as_str(), &args["json"]) {
            (Some(from), ..) => {
                let (root, from) = (self.root.clone(), from.to_string());
                let read = blocking(move || {
                    let text = read_file(&root, &from, &["csv", "json"])?;
                    Ok((text, from.ends_with(".json")))
                });
                let (text, json) = read.await?.map_err(|why: String| ToolError::new(why))?;
                if json != file.ends_with(".json") {
                    return err("`file` must have the same ending as `from`.");
                }
                Some(text)
            }
            (_, Some(csv), _) if file.ends_with(".csv") => Some(format!("{}\n", csv.trim_end())),
            (_, _, json) if !json.is_null() && file.ends_with(".json") => {
                Some(format!("{}\n", serde_json::to_string_pretty(json).expect("it is JSON")))
            }
            (_, None, Value::Null) => None,
            _ => {
                return err(
                    "`csv` goes into a file that ends in .csv, and `json` into one that ends in .json.",
                );
            }
        };
        let scene = arg_opt_str(args, "scene").map(String::from);
        let changes_chart = ["element", "chart", "props"].iter().any(|key| !args[key].is_null());
        if scene.is_none() && changes_chart {
            return err("Say on which `scene` the chart is.");
        }
        let args = args.clone();
        let on = scene.clone();
        let work = move |clip: &clip_model::Clip| match &on {
            Some(scene) => on_scene(clip, scene),
            None => Work::on_clip("Changing the numbers"),
        };
        let root = self.root.clone();
        let make = move |to: &mut Contents| {
            let mut text = match (text, to.files.get(&at)) {
                (Some(text), _) => text,
                (None, Some(text)) => text.clone(),
                (None, None) => {
                    let have: Vec<_> = to.files.keys().filter(|path| is_rows(path)).collect();
                    return err(format!(
                        "There is no `{at}` yet, so give its rows with `csv`, `json` or `from`. The clip has {}.",
                        ticked(&have)
                    ));
                }
            };
            if let Some(cells) = args["set"].as_array() {
                if !file.ends_with(".csv") {
                    return err(
                        "`set` changes cells of a CSV file. Give the rows of this one again.",
                    );
                }
                text = set_cells(&text, cells)?;
            }
            let read = rows::read(&file, &text)
                .map_err(|why| ToolError::new(format!("Nothing was changed: `{at}` {why}.")))?;
            to.files.insert(at.clone(), text);
            let mut out = described(&file, &read);
            if let Some(scene) = &scene
                && changes_chart
            {
                let mut props = Map::from_iter([("rows".to_string(), json!(file))]);
                let tag = arg_opt_str(&args, "chart");
                let stem = file.split('.').next().unwrap_or_default();
                let id = arg_opt_str(&args, "element").map_or_else(
                    || crate::tools::fresh_id(stem, |id| has(to, scene, id)),
                    String::from,
                );
                if let Some(tag) = tag.filter(|_| !has(to, scene, &id)) {
                    props.extend(room(tag, &to.clip.size));
                }
                props.extend(args["props"].as_object().cloned().unwrap_or_default());
                let long = matches!(tag, Some("LineChart" | "AreaChart" | "CountUp"));
                let enter = json!({ "at": 0.3, "dur": if long { 1.2 } else { 0.6 }, "preset": PART_BY_PART, "stagger": 0.15 });
                place(to, Placed { scene, id: &id, tag, props, enter })?;
                let wrong = chart_problems(to, scene);
                if let Some(why) = wrong.iter().find(|found| found.element == id) {
                    return err(format!("Nothing was changed. {}", why.message));
                }
                out["scene"] = json!(scene);
                out["element"] = json!(id);
                out["version"] =
                    json!(to.files.get(&code_file(scene)).map(|source| version(source)));
            }
            out["usedIn"] = json!(users(to, &file));
            let mut problems: Vec<String> = Vec::new();
            for scene in to.clip.scenes.iter().map(|scene| &scene.id) {
                problems.extend(chart_problems(to, scene).into_iter().map(|found| found.message));
            }
            problems.extend(sheets::changed(&root, &file, &read));
            if !problems.is_empty() {
                out["problems"] = json!(problems);
            }
            Ok(out)
        };
        Ok(ToolOutput::json(self.edit(engine, &path, work, make).await?))
    }

    pub(crate) async fn place_diagram(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let scene = arg_str(args, "scene")?.to_string();
        let live = self.open(engine, &path).await?;
        let clip = self.store.contents(live.doc())?.clip;
        if clip.scene(&scene).is_none() {
            return crate::edits::no_scene(&clip, &scene);
        }
        let from = arg_opt_str(args, "from");
        let named = |text: &str| text.rsplit('/').next().unwrap_or_default().to_string();
        let file = match (arg_opt_str(args, "file"), from, args["embed"]["src"].as_str()) {
            (Some(file), ..) => file.strip_prefix("media/").unwrap_or(file).to_string(),
            (_, Some(from), _) => named(from),
            (_, _, Some(src)) => {
                let name = arg_opt_str(&args["embed"], "view").unwrap_or(src);
                format!("{}.svg", crate::tools::fresh_id(&named(name), |_| false))
            }
            _ => {
                return err(
                    "Say which diagram: `from`, `embed`, or `file` for one in the clip's media.",
                );
            }
        };
        let plain = file.strip_suffix(".svg").is_some_and(|stem| {
            !stem.is_empty()
                && !stem.starts_with('.')
                && stem.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        });
        if !plain {
            return err(format!(
                "`{file}` cannot be the name of the diagram. Give `file` of letters, digits, dots, hyphens and underscores, ending in .svg."
            ));
        }
        let new = match (from, args["embed"].is_object()) {
            (Some(_), true) => return err("Give `from` or `embed`, not both."),
            (Some(from), _) => {
                let (root, from) = (self.root.clone(), from.to_string());
                let read = blocking(move || read_file(&root, &from, &["svg"])).await?;
                Some(read.map_err(ToolError::new)?)
            }
            (None, true) => {
                let of: EmbedRef = serde_json::from_value(args["embed"].clone())
                    .map_err(|e| ToolError::new(format!("`embed` is not right: {e}.")))?;
                let view = engine.embed(&of, 960.0, 540.0).await;
                if let Some(why) = view.problem {
                    return err(format!("`{}` could not be drawn. {why}", of.src));
                }
                Some(view.svg)
            }
            (None, false) => None,
        };
        let (root, folder) = (self.root.clone(), self.root.join(&path));
        let (name, replace) = (file.clone(), args["replace"] == true);
        let read = blocking(move || -> Result<(Drawing, Option<String>, bool), String> {
            let at = format!("media/{name}");
            let there = read_picture(&root, &folder, &at).ok();
            let text = match (&new, &there) {
                (Some(new), _) => new.clone(),
                (None, Some(there)) => String::from_utf8_lossy(there).into_owned(),
                (None, None) => {
                    return Err(format!("There is no diagram `{at}` in the clip's folder."));
                }
            };
            let drawing = diagram::read(&text).map_err(|why| format!("The diagram {why}."))?;
            let same = there.as_deref() == Some(text.as_bytes());
            if there.is_some() && !same && !replace {
                return Err(format!(
                    "There is another `{at}` already. Give this one a different `file`, or write over that one with `replace`."
                ));
            }
            Ok((drawing, (!same).then_some(text), there.is_some()))
        });
        let (drawing, write, there) = read.await?.map_err(ToolError::new)?;
        let changed = write.as_deref().map(version);
        // A new file is there before the scene names it. One in use is written over once the change is made.
        let (write, over) = if there { (None, write) } else { (write, None) };
        if over.is_some() {
            Landing::current().writes_over(format!("media/{file}"));
        }
        let (put_in, put_as) = ((self.root.clone(), self.root.join(&path)), file.clone());
        let at = file.clone();

        let mut props = Map::from_iter([("of".to_string(), json!(file))]);
        let (wide, tall) = (f64::from(clip.size.width), f64::from(clip.size.height));
        let edge = (wide.min(tall) * 0.12).round();
        let given = args["props"].as_object().cloned().unwrap_or_default();
        let id = arg_opt_str(args, "element").map(String::from);
        let (args, on, name) = (args.clone(), scene.clone(), file.clone());
        let (root, folder) = (self.root.clone(), self.root.join(&path));
        let make = move |to: &mut Contents| {
            let stem = name.trim_end_matches(".svg");
            // The diagram of this file that is there is the one that is meant.
            let there = diagrams(to, &on).into_iter().find(|(_, of)| *of == name).map(|(id, _)| id);
            let id =
                id.or(there).unwrap_or_else(|| crate::tools::fresh_id(stem, |id| has(to, &on, id)));
            if !has(to, &on, &id) {
                for (key, value) in [
                    ("x", edge),
                    ("y", edge),
                    ("width", wide - 2.0 * edge),
                    ("height", tall - 2.0 * edge),
                ] {
                    props.insert(key.into(), json!(value));
                }
            }
            props.extend(given);
            // About five seconds for all of it, however many parts there are.
            let steps = drawing.parts.iter().map(|part| part.turn).fold(0.0, f64::max);
            let stagger = (4.0 / steps.max(1.0)).clamp(0.08, 0.5);
            let stagger = (stagger * 100.0).round() / 100.0;
            let enter =
                json!({ "at": 0.3, "dur": 0.5, "preset": PART_BY_PART, "stagger": stagger });
            place(to, Placed { scene: &on, id: &id, tag: Some(DIAGRAM), props, enter })?;
            let source = source_of(to, &on)?;
            let elements = code::outline(&on, source).map_err(ToolError::new)?;
            let element = elements
                .iter()
                .find(|e| e.id == id)
                .ok_or_else(|| ToolError::new("The diagram was not placed."))?;
            let parts = on_frame(&drawing, element);
            if let Some(stops) = args["focus"].as_array() {
                let camera = travel(stops, &parts, (wide, tall))?;
                let timeline = to.timelines.entry(on.clone()).or_insert_with(timeline::empty);
                let mut whole = Value::Object(std::mem::take(timeline));
                merge(&mut whole, "camera", &camera);
                let read = timeline::read(whole.to_string().as_bytes());
                *timeline = read.map_err(|e| {
                    ToolError::new(format!("Nothing was changed. The timeline {e}."))
                })?;
            }
            let moves = to.timelines.get(&on).map(|timeline| &timeline[TRACKS][&id]["--pick"]);
            let moves = moves.and_then(Value::as_array).into_iter().flatten();
            let moves = moves.filter_map(|key| key[1].as_str()).filter(|pick| !pick.is_empty());
            for pick in picks(element).into_iter().chain(moves.map(String::from)) {
                if !parts.iter().any(|part| part.id == pick) {
                    let ids: Vec<_> = parts.iter().map(|part| &*part.id).collect();
                    return err(format!(
                        "The diagram has no part `{pick}`. It has {}.",
                        ticked(&ids)
                    ));
                }
            }
            // The file is written once nothing else can go wrong.
            if let Some(text) = write {
                keep(&root, &folder, &name, &text)?;
            }
            let parts: Vec<Value> = parts.iter().map(Spot::json).collect();
            let mut out = json!({ "scene": on, "element": id, "file": format!("media/{name}"), "parts": parts });
            out["version"] = json!(to.files.get(&code_file(&on)).map(|source| version(source)));
            if !drawing.left_out.is_empty() {
                out["notes"] = json!([format!(
                    "A clip cannot draw these elements of the file, so they are left out: {}.",
                    ticked(&drawing.left_out)
                )]);
            }
            Ok(out)
        };
        let work = move |clip: &clip_model::Clip| on_scene(clip, &scene);
        // Written beside the other first, so that only a rename is left once the scene has changed.
        let (media, beside) = (put_in.1.join("media"), format!(".{put_as}.new"));
        let (new, to) = (media.join(&beside), media.join(&put_as));
        let replaces = over.is_some();
        if let Some(text) = over {
            blocking(move || keep(&put_in.0, &put_in.1, &beside, &text)).await??;
        }
        let out = self.edit(engine, &path, work, make).await;
        if replaces {
            let made = out.is_ok();
            let done = blocking(move || {
                let done = if made { std::fs::rename(&new, &to) } else { Ok(()) };
                let _ = std::fs::remove_file(&new);
                done
            });
            done.await?.map_err(|e| {
                ToolError::new(format!(
                    "The scene was changed, but `media/{at}` could not be written over: {e}."
                ))
            })?;
        }
        let out = out?;
        // The file is not in the live clip, so this tells the pages to draw it again.
        if let Some(version) = changed {
            crate::live::drawing(&mut live.doc().transact_mut_with(CLAUDE), &at, &version);
        }
        Ok(ToolOutput::json(out))
    }
}

/// Write a diagram into the clip's `media/`.
fn keep(root: &Path, folder: &Path, name: &str, text: &str) -> Result<(), ToolError> {
    let at = folder.join("media").join(name);
    if !inside(root, &at) {
        return err("The clip's `media` folder leads outside the project.");
    }
    let made = std::fs::create_dir_all(folder.join("media"));
    let written = made.and_then(|()| write_atomic(&at, text.as_bytes()));
    written.map_err(|e| ToolError::new(format!("`media/{name}` could not be written: {e}.")))
}

/// Where a new chart goes on a frame that its own defaults, which are for 1920 by 1080, do not fit.
fn room(tag: &str, size: &clip_model::Size) -> Map<String, Value> {
    let (wide, tall) = (f64::from(size.width), f64::from(size.height));
    if (wide, tall) == (1920.0, 1080.0) {
        return Map::new();
    }
    let edge = (wide.min(tall) * 0.1).round();
    let all = match tag {
        "CountUp" => vec![("x", wide / 2.0), ("y", tall / 2.0), ("size", wide.min(tall) * 0.2)],
        "ValueStrip" => vec![("x", edge), ("y", tall * 0.4), ("width", wide - 2.0 * edge)],
        _ => vec![
            ("x", edge),
            ("y", tall * 0.25),
            ("width", wide - 2.0 * edge),
            ("height", tall * 0.6),
        ],
    };
    all.into_iter().map(|(name, value)| (name.to_string(), json!(value.round() as i64))).collect()
}

fn has(contents: &Contents, scene: &str, id: &str) -> bool {
    let source = contents.files.get(&code_file(scene));
    let elements = source.and_then(|source| code::outline(scene, source).ok()).unwrap_or_default();
    elements.iter().any(|element| element.id == id)
}

/// The diagrams of a scene: the id of the element, and its file.
fn diagrams(contents: &Contents, scene: &str) -> Vec<(String, String)> {
    let source = contents.files.get(&code_file(scene));
    let elements = source.and_then(|source| code::outline(scene, source).ok()).unwrap_or_default();
    let all = elements.into_iter().filter(|element| element.name == DIAGRAM);
    all.filter_map(|e| Some((e.id.clone(), plain(&e, "of")?.as_str()?.to_string()))).collect()
}

/// A prop that is plain data.
pub(crate) fn plain<'a>(element: &'a Element, name: &str) -> Option<&'a Value> {
    match element.props.get(name)? {
        Setting::Value(value) => Some(value),
        Setting::Code(_) => None,
    }
}

fn picks(element: &Element) -> Vec<String> {
    match plain(element, "pick") {
        Some(Value::String(pick)) => vec![pick.clone()],
        Some(Value::Array(all)) => {
            all.iter().filter_map(|v| v.as_str().map(String::from)).collect()
        }
        _ => Vec::new(),
    }
}

/// The scenes that name a file of rows.
pub(crate) fn users(contents: &Contents, file: &str) -> Vec<String> {
    let scenes = contents.clip.scenes.iter().filter(|scene| {
        let source = contents.files.get(&code_file(&scene.id));
        source.is_some_and(|source| {
            rows_of(&contents.files, source).iter().any(|(name, _)| *name == file)
        })
    });
    scenes.map(|scene| scene.id.clone()).collect()
}

/// A part of a diagram where it is on the frame.
struct Spot {
    id: String,
    words: String,
    joins: bool,
    on: kurbo::Rect,
}

impl Spot {
    fn json(&self) -> Value {
        let center = self.on.center();
        let mut out = json!({
            "id": self.id,
            "center": [center.x.round(), center.y.round()],
            "size": [self.on.width().round(), self.on.height().round()],
        });
        if !self.words.is_empty() {
            out["words"] = json!(self.words);
        }
        if self.joins {
            out["connector"] = json!(true);
        }
        out
    }
}

fn on_frame(drawing: &Drawing, element: &Element) -> Vec<Spot> {
    let n = |name: &str, or: f64| plain(element, name).and_then(Value::as_f64).unwrap_or(or);
    // What `Diagram` has when a prop is missing.
    let place = [n("x", 160.0), n("y", 160.0), n("width", 1600.0), n("height", 760.0)];
    let to = diagram::fit(drawing, place);
    // In the order in which they come.
    let mut all: Vec<_> = drawing.parts.iter().collect();
    all.sort_by(|a, b| a.turn.total_cmp(&b.turn));
    let parts = all.into_iter().map(|part| Spot {
        id: part.id.clone(),
        words: part.words.clone(),
        joins: part.joins,
        on: to.transform_rect_bbox(part.on),
    });
    parts.collect()
}

/// The keyframes of a camera that goes from part to part.
fn travel(stops: &[Value], parts: &[Spot], (wide, tall): (f64, f64)) -> Result<Value, ToolError> {
    let round = |n: f64| (n * 1000.0).round() / 1000.0;
    let mut now = [wide / 2.0, tall / 2.0, 1.0];
    let mut keys: [Vec<Value>; 3] = Default::default();
    let mut free = -1.0;
    for stop in stops {
        let at = stop["at"].as_f64().unwrap_or_default();
        let dur = stop["dur"].as_f64().unwrap_or(TRAVEL);
        if at < free {
            return err(format!(
                "The camera is still moving at {at} s. Each `focus` has to start after the one before has ended."
            ));
        }
        let next = match arg_opt_str(stop, "part") {
            None => [wide / 2.0, tall / 2.0, stop["zoom"].as_f64().unwrap_or(1.0)],
            Some(id) => {
                let Some(part) = parts.iter().find(|part| part.id == id) else {
                    let ids: Vec<_> = parts.iter().map(|part| &*part.id).collect();
                    return err(format!(
                        "The diagram has no part `{id}`. It has {}.",
                        ticked(&ids)
                    ));
                };
                let room = (wide / part.on.width().max(1.0)).min(tall / part.on.height().max(1.0));
                let zoom = stop["zoom"].as_f64().unwrap_or((room * FILLS).clamp(1.0, CLOSEST));
                // The view stays on the frame, so that its edge never shows.
                let keep = |center: f64, size: f64| {
                    let half = size / zoom.max(1.0) / 2.0;
                    center.clamp(half, size - half)
                };
                let center = part.on.center();
                [keep(center.x, wide), keep(center.y, tall), zoom]
            }
        };
        for ((keys, now), next) in keys.iter_mut().zip(now).zip(next) {
            keys.push(json!([round(at), round(now)]));
            keys.push(json!([round(at + dur), round(next), "in-out"]));
        }
        (now, free) = (next, at + dur + 0.001);
    }
    let [x, y, zoom] = keys;
    Ok(json!({ "x": x, "y": y, "zoom": zoom }))
}
