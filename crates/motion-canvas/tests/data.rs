//! Charts and diagrams: Claude's tools that connect them, and what the check says of their numbers.

mod support;

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::Path;

use canvas_engine::{How, Module, Place, Use};
use canvas_motion::{Frames, Renderer};
use motion_canvas::scene::ready;
use motion_canvas::style::Style;
use serde_json::{Value, json};
use support::{Project, write};

const SCENE: &str = "import { color } from '@kit';\nexport default function Title() {\n  return (\n    <g>\n      <rect width={1920} height={1080} fill={color.canvas} />\n      <text data-dc-id=\"title\" x={160} y={190} fontSize={76}>It took 15 days</text>\n    </g>\n  );\n}\n";
const FLOW: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="720" height="200" viewBox="0 0 720 200">
<g data-anchor="ask-give"><path d="M170 80H506" fill="none" stroke="#777"/></g>
<g data-anchor="ask"><rect x="20" y="50" width="150" height="60" fill="#eee"/><text x="95" y="85">Ask</text></g>
<g data-anchor="give"><rect x="506" y="50" width="180" height="60" fill="#eee"/><text x="596" y="85">Give</text></g>
</svg>"##;

/// A project whose scene `title` has code and a sound timeline.
async fn drawn() -> Project {
    let project = Project::new();
    good(
        &project,
        "write_scene",
        json!({ "path": "c", "scene": "title", "source": SCENE,
            "timeline": { "version": 1, "tracks": {} } }),
    )
    .await;
    project
}

async fn good(project: &Project, tool: &str, args: Value) -> Value {
    let (ok, said) = project.call(tool, args).await;
    assert!(ok, "{tool}: {said}");
    said
}

async fn refused(project: &Project, tool: &str, args: Value, why: &str) {
    let (ok, said) = project.call(tool, args).await;
    assert!(!ok && said.as_str().unwrap().contains(why), "{tool}: {said}");
}

async fn chart(project: &Project) -> Value {
    good(
        project,
        "bind_data",
        json!({ "path": "c", "file": "days.csv", "csv": "month,days\nJanuary,14\nApril,16\nJuly,15",
            "scene": "title", "chart": "BarChart", "props": { "pick": "April" } }),
    )
    .await
}

async fn findings(project: &Project) -> Vec<String> {
    let said = good(project, "check", json!({ "path": "c" })).await;
    // These scenes have no timing.
    let all = said["findings"].as_array().unwrap().iter().filter(|found| found["kind"] != "still");
    all.map(|found| found["message"].as_str().unwrap().to_string()).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_chart_is_added_and_bound_to_rows() {
    let project = drawn().await;
    let made = chart(&project).await;
    assert_eq!((&made["element"], &made["count"]), (&json!("days"), &json!(3)));
    assert_eq!(made["usedIn"], json!(["title"]));
    assert_eq!(made.get("problems"), None, "{made}");
    let live = project.live().await;
    let now = project.contents(live.doc());
    let source = &now.files["scenes/title.tsx"];
    assert!(source.contains("import { BarChart } from '@chart';"), "{source}");
    assert!(source.contains(r#"<BarChart data-dc-id="days" rows="days.csv" pick="April" />"#));
    assert_eq!(now.timelines["title"]["tracks"]["days"]["enter"]["preset"], "build");
    // All of it was one step.
    let history = project.module.store().history(live.doc()).unwrap();
    assert_eq!(history.depth().undo, 2);

    // A cell, by what its row is called, and another prop. The rest stays.
    let changed = good(
        &project,
        "bind_data",
        json!({ "path": "c", "file": "data/days.csv", "scene": "title", "element": "days",
            "set": [{ "row": "July", "column": "days", "value": 9 }],
            "props": { "pick": "July", "stacked": true } }),
    )
    .await;
    assert_eq!(changed["rows"][2], json!({ "month": "July", "days": 9 }));
    let now = project.contents(live.doc());
    assert_eq!(now.files["data/days.csv"], "month,days\nJanuary,14\nApril,16\nJuly,9\n");
    let source = &now.files["scenes/title.tsx"];
    assert!(source.contains(r#"rows="days.csv" pick="July" stacked"#), "{source}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_chart_goes_after_what_a_loop_draws() {
    let project = drawn().await;
    let looped = SCENE.replace(
        "    </g>\n",
        "      {[1, 2, 3].map((n) => (\n        <><circle r={n} /><text>a</text></>\n      ))}\n    </g>\n",
    );
    good(&project, "write_scene", json!({ "path": "c", "scene": "title", "source": looped })).await;
    chart(&project).await;
    let live = project.live().await;
    let source = project.contents(live.doc()).files["scenes/title.tsx"].clone();
    assert!(source.find("<BarChart") > source.find("))}"), "{source}");
    assert!(source.contains("import { BarChart }"), "{source}");
    assert!(source.contains("/>\n    </g>"), "{source}");
    // Two columns of one name are told apart, also when a cell is set.
    let twice = json!({ "path": "c", "file": "twice.csv", "csv": "month,Sales,Sales\nJuly,1,2",
        "set": [{ "row": "July", "column": "Sales 2", "value": 9 }] });
    let made = good(&project, "bind_data", twice).await;
    assert_eq!(made["rows"][0]["Sales 2"], 9);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_chart_fits_a_tall_frame() {
    let project = drawn().await;
    good(&project, "edit_clip", json!({ "path": "c", "shape": "9:16" })).await;
    chart(&project).await;
    let live = project.live().await;
    let source = project.contents(live.doc()).files["scenes/title.tsx"].clone();
    assert!(source.contains("x={108}") && source.contains("width={864}"), "{source}");
}

#[tokio::test(flavor = "multi_thread")]
async fn what_cannot_be_bound_changes_nothing() {
    let project = drawn().await;
    chart(&project).await;
    let live = project.live().await;
    let before = project.contents(live.doc());
    let with = |more: Value| {
        let mut args = json!({ "path": "c", "file": "days.csv" });
        args.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        args
    };
    for (args, why) in [
        (with(json!({ "file": "../x.csv", "csv": "a\n1" })), "cannot hold rows"),
        (with(json!({ "file": "b.csv" })), "There is no `data/b.csv` yet"),
        (with(json!({ "file": "b.csv", "from": "../b.csv" })), "not in the project"),
        (with(json!({ "file": "b.json", "csv": "a\n1" })), "`csv` goes into a file"),
        (
            with(json!({ "set": [{ "row": "May", "column": "days", "value": 1 }] })),
            "There is no row `May`",
        ),
        (
            with(json!({ "set": [{ "row": 0, "column": "cost", "value": 1 }] })),
            "They have `month`, `days`",
        ),
        (with(json!({ "element": "days" })), "Say on which `scene`"),
        (with(json!({ "scene": "title", "element": "other" })), "has no element `other`"),
        (
            with(json!({ "scene": "title", "element": "title", "chart": "BarChart" })),
            "is there already",
        ),
        (
            with(json!({ "scene": "title", "element": "days", "props": { "value": "cost" } })),
            "asks for the column `cost`",
        ),
        (
            with(json!({ "scene": "title", "element": "days", "props": { "pick": "May" } })),
            "picks `May`",
        ),
    ] {
        refused(&project, "bind_data", args, why).await;
    }
    assert_eq!(project.contents(live.doc()).files, before.files);
}

#[tokio::test(flavor = "multi_thread")]
async fn no_number_has_to_agree_with_rows_that_are_made_up() {
    let project = drawn().await;
    let starters: Value =
        serde_json::from_str(include_str!("../../../canvas/src/starter-rows.json")).unwrap();
    let bind = |csv: &str| json!({ "path": "c", "file": "new.csv", "csv": csv, "scene": "title", "chart": "BarChart" });
    good(&project, "bind_data", bind(starters["months"].as_str().unwrap())).await;
    let words =
        json!({ "path": "c", "scene": "title", "element": "title", "text": "Took 21 days" });
    good(&project, "set_text", words).await;
    assert_eq!(findings(&project).await, Vec::<String>::new());
    let own = json!({ "path": "c", "file": "new.csv", "csv": "month,days\nJanuary,14\nApril,16" });
    good(&project, "bind_data", own).await;
    assert!(findings(&project).await.concat().contains("says 21"));
    // Made-up rows beside them back what their own chart's scene says, and nothing else.
    let made_up = json!({ "path": "c", "file": "other.csv", "csv": starters["steps"] });
    good(&project, "bind_data", made_up.clone()).await;
    let words = json!({ "path": "c", "scene": "title", "element": "title", "text": "It took 40" });
    good(&project, "set_text", words).await;
    assert!(findings(&project).await.concat().contains("says 40"));
    let mut drawn = made_up;
    drawn["scene"] = json!("title");
    drawn["chart"] = json!("Waterfall");
    good(&project, "bind_data", drawn).await;
    assert_eq!(findings(&project).await, Vec::<String>::new());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_number_that_no_row_has_is_found() {
    let project = drawn().await;
    // Without rows there is nothing to hold a number to.
    assert_eq!(findings(&project).await, Vec::<String>::new());
    chart(&project).await;
    assert_eq!(findings(&project).await, Vec::<String>::new());

    good(
        &project,
        "set_text",
        json!({ "path": "c", "scene": "title", "element": "title", "text": "It took 21 days" }),
    )
    .await;
    write(
        project.root(),
        "c/script.md",
        "It took fifteen days, and then 45 in all.\nNow 99.\n\n## 40-days\n\nWords.\n",
    );
    let live = project.live().await;
    support::until(|| project.contents(live.doc()).files["script.md"].contains("99")).await;
    let said = good(&project, "check", json!({ "path": "c" })).await;
    let all = said["findings"].as_array().unwrap();
    assert_eq!(all.len(), 2, "{said}");
    assert_eq!((&all[0]["element"], &all[0]["kind"]), (&json!("title"), &json!("number")));
    assert!(all[0]["message"].as_str().unwrap().contains("says 21"));
    assert!(all[1]["message"].as_str().unwrap().contains("On line 2 of `script.md`"));
    let captions = "WEBVTT\n\n00:00:02.500 --> 00:00:04.000\nIt took 33 days\n";
    write(project.root(), "c/captions/en.vtt", captions);
    support::until(|| project.contents(live.doc()).files.contains_key("captions/en.vtt")).await;
    let said = good(&project, "check", json!({ "path": "c" })).await;
    let caption = said["findings"].as_array().unwrap().iter().find(|f| f["at"] == 2.5).unwrap();
    assert!(caption["message"].as_str().unwrap().contains("says 33"), "{said}");
    let one = good(&project, "check", json!({ "path": "c", "scene": "title" })).await;
    assert_eq!(one["findings"].as_array().unwrap().len(), 1);
    // Only the words of a caption are held to the rows, and not its times.
    let cue = json!({ "scene": "title", "at": 0.25, "until": 1.5, "text": "It took 34 days" });
    let captions = json!({ "version": 1, "cues": [cue] }).to_string();
    write(project.root(), "c/captions/en.json", &captions);
    support::until(|| project.contents(live.doc()).files.contains_key("captions/en.json")).await;
    let one = good(&project, "check", json!({ "path": "c", "scene": "title" })).await;
    let found = one["findings"].as_array().unwrap();
    let ours: Vec<_> = found.iter().filter(|f| f["at"] == 0.25).collect();
    assert!(ours.len() == 1 && found.len() == 2, "{one}");
    assert!(ours[0]["message"].as_str().unwrap().contains("says 34"), "{one}");
    // One scene is told of its own captions that do not show.
    write(project.root(), "c/captions/en.json", &captions.replace("0.25", "99.5"));
    let late = || project.contents(live.doc()).files["captions/en.json"].contains("99.5");
    support::until(late).await;
    let one = good(&project, "check", json!({ "path": "c", "scene": "title" })).await;
    assert!(one["problems"].to_string().contains("because of its times"), "{one}");
    std::fs::remove_file(project.root().join("c/captions/en.json")).unwrap();

    // Rows that lose a column that a chart reads.
    good(
        &project,
        "bind_data",
        json!({ "path": "c", "file": "days.csv", "csv": "month,n\nMay,21" }),
    )
    .await;
    let left = findings(&project).await.join("\n");
    assert!(left.contains("picks `April`") && !left.contains("says 21"), "{left}");

    // A sound that lost what it goes with is said once.
    let tick = json!({ "kind": "effect", "preset": "tick", "scene": "title", "element": "days" });
    let added = good(&project, "set_audio", json!({ "path": "c", "add": [tick] })).await;
    let gone = json!({ "path": "c", "scene": "title", "tracks": { "days": null } });
    good(&project, "set_timing", gone).await;
    let said = good(&project, "check", json!({ "path": "c" })).await;
    let sounds = said["problems"].as_array().unwrap().iter();
    let sounds = sounds.filter(|problem| problem.as_str().unwrap().contains("sound"));
    assert_eq!(sounds.count(), 1, "{said} {added}");
    let one = good(&project, "check", json!({ "path": "c", "scene": "title" })).await;
    assert_eq!(one["problems"].to_string().matches("sound").count(), 1, "{one}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_workbook_with_newer_numbers_is_told_and_never_taken() {
    let project = drawn().await;
    let range = |days: u32| {
        json!({
            "format": "sheet-range.v1", "name": "wait",
            "columns": [{ "name": "month", "type": "text", "format": "General" },
                { "name": "days", "type": "number", "format": "0" }],
            "rows": [["January", 14], ["April", days]],
            "source": { "workbook": "plan.sheet", "range": "Wait!A1:B3", "hash": format!("h{days}") },
        })
        .to_string()
    };
    write(project.root(), "plan.sheet/publish/wait.json", &range(16));
    let args = json!({ "path": "c", "file": "wait.json", "from": "plan.sheet/publish/wait.json",
        "scene": "title", "chart": "LineChart" });
    let made = good(&project, "bind_data", args).await;
    assert_eq!(made["source"]["workbook"], "plan.sheet");
    let quiet = |all: Vec<String>| all.into_iter().filter(|m| m.contains("workbook")).count();
    assert_eq!(quiet(findings(&project).await), 0);
    write(project.root(), "plan.sheet/publish/wait.json", &range(12));
    let told = findings(&project).await.join("\n");
    assert!(told.contains("`plan.sheet` has newer numbers than `data/wait.json`"), "{told}");
    let live = project.live().await;
    assert!(project.contents(live.doc()).files["data/wait.json"].contains("16"));
    let again = json!({ "path": "c", "file": "wait.json", "from": "plan.sheet/publish/wait.json" });
    good(&project, "bind_data", again).await;
    assert_eq!(quiet(findings(&project).await), 0);
    assert!(project.contents(live.doc()).files["data/wait.json"].contains("12"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_diagram_is_placed_and_the_camera_goes_to_its_parts() {
    let project = drawn().await;
    write(project.root(), "docs/flow.svg", FLOW);
    let place = |more: Value| {
        let mut args = json!({ "path": "c", "scene": "title" });
        args.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        args
    };
    let made = good(&project, "place_diagram", place(json!({ "from": "docs/flow.svg" }))).await;
    assert_eq!((&made["element"], &made["file"]), (&json!("flow"), &json!("media/flow.svg")));
    let parts: Vec<_> = made["parts"].as_array().unwrap().iter().map(|p| &p["id"]).collect();
    assert_eq!(parts, ["ask", "ask-give", "give"]);
    assert_eq!(project.text("c/media/flow.svg"), FLOW);

    // The same diagram again is the one that is there.
    let focus = json!([{ "part": "give", "at": 2 }, { "at": 3 }]);
    let moved = place(json!({ "file": "flow.svg", "props": { "pick": "give" }, "focus": focus }));
    good(&project, "place_diagram", moved).await;
    let live = project.live().await;
    let now = project.contents(live.doc());
    assert_eq!(now.files["scenes/title.tsx"].matches("<Diagram").count(), 1);
    let camera = &now.timelines["title"]["tracks"]["camera"];
    let camera = if camera.is_null() { &now.timelines["title"]["camera"] } else { camera };
    assert!(camera["zoom"][1][1].as_f64().unwrap() > 1.0, "{camera}");
    assert_eq!(camera["zoom"][3][1].as_f64(), Some(1.0));
    let pick = json!({ "flow": { "--pick": [[0, "ask"], [1, "aks"]] } });
    good(&project, "set_timing", place(json!({ "tracks": pick }))).await;
    let told = findings(&project).await.join("\n");
    assert!(told.contains("points out `aks`") && !told.contains("points out `ask`"), "{told}");
    let none = json!({ "flow": { "--pick": null } });
    good(&project, "set_timing", place(json!({ "tracks": none }))).await;
    assert_eq!(findings(&project).await, Vec::<String>::new());
    std::fs::rename(project.root().join("c/media/flow.svg"), project.root().join("c/x")).unwrap();
    assert!(findings(&project).await[0].contains("missing or cannot be read"));
    std::fs::rename(project.root().join("c/x"), project.root().join("c/media/flow.svg")).unwrap();

    write(project.root(), "docs/flow.svg", &FLOW.replace("Ask<", "Request<"));
    let version = || {
        use canvas_engine::yrs::{Map, Transact};
        let doc = live.doc();
        let drawings = doc.get_or_insert_map("drawings");
        drawings.get(&doc.transact(), "flow.svg").map(|v| v.to_string(&doc.transact()))
    };
    let before = version();
    assert!(before.is_some());
    let other = place(json!({ "from": "docs/flow.svg" }));
    refused(&project, "place_diagram", other, "write over that one with `replace`").await;
    for (args, why) in [
        (json!({}), "Say which diagram"),
        (json!({ "file": "gone.svg" }), "There is no diagram"),
        (json!({ "from": "docs/none.svg" }), "There is no file"),
        (json!({ "file": "flow.svg", "props": { "pick": "nobody" } }), "has no part `nobody`"),
        (json!({ "file": "flow.svg", "focus": [{ "part": "x", "at": 1 }] }), "has no part `x`"),
    ] {
        refused(&project, "place_diagram", place(args), why).await;
    }
    let over = place(json!({ "from": "docs/flow.svg", "replace": true }));
    let made = good(&project, "place_diagram", over).await;
    assert_eq!(made["parts"][0]["words"], "Request");
    // An open page sees that it is another file.
    assert_ne!(version(), before);
}

/// The frames of the scene `title`, as numbers that differ when the pixels do.
async fn frames(project: &Project) -> Vec<u64> {
    let live = project.live().await;
    let contents = project.contents(live.doc());
    let kit =
        canvas_engine::kits::load(&support::starter(), canvas_engine::kits::KitSource::Plugin);
    let (style, _) = Style::read(Some(&kit.unwrap()), &contents.clip.theme);
    let scene = contents.clip.scene("title").unwrap();
    let root: &Path = project.root();
    let scene = ready(&contents, scene, &style, root, &root.join("c")).unwrap();
    let renderer = Renderer { program: support::program(), ..Renderer::default() };
    let mut out = Vec::new();
    let notes = renderer.draw(&scene, &Frames { fps: 4, range: 0..12, scale: 0.25 }, |frame| {
        let mut hash = DefaultHasher::new();
        frame.pixels.hash(&mut hash);
        out.push(hash.finish());
        Ok(())
    });
    assert_eq!(notes.unwrap(), Default::default());
    out
}

#[tokio::test(flavor = "multi_thread")]
async fn a_row_changes_only_the_frames_that_show_it() {
    let project = drawn().await;
    chart(&project).await;
    // The bars arrive at 0.5, 1.25 and 2 s.
    let timing = json!({ "days": { "enter": { "at": 0.5, "dur": 0.5, "stagger": 0.75 } } });
    good(&project, "set_timing", json!({ "path": "c", "scene": "title", "tracks": timing })).await;
    let first = frames(&project).await;
    let july = json!([{ "row": "July", "column": "days", "value": 9 }]);
    good(&project, "bind_data", json!({ "path": "c", "file": "days.csv", "set": july })).await;
    let second = frames(&project).await;
    let changed: Vec<_> = (0..12).filter(|n| first[*n] != second[*n]).collect();
    assert_eq!(changed, [9, 10, 11]);
    // Rows that the scene does not name change nothing.
    let other = json!({ "path": "c", "file": "other.csv", "csv": "a,b\nx,1" });
    good(&project, "bind_data", other).await;
    assert_eq!(frames(&project).await, second);
}

/// The example with charts has to open, draw and pass its own check.
#[tokio::test(flavor = "multi_thread")]
async fn the_examples_pass_the_check() {
    for name in ["request-flow", "quick-access"] {
        let project = Project::new();
        let example = Path::new(&std::env::var_os("CARGO_MANIFEST_DIR").unwrap())
            .join("../../examples")
            .join(name);
        for folder in ["", "data", "media", "parts", "scenes", "captions"] {
            let Ok(files) = std::fs::read_dir(example.join(folder)) else { continue };
            for file in files.map(Result::unwrap).filter(|file| file.path().is_file()) {
                let to = format!("flow/{folder}/{}", file.file_name().to_str().unwrap());
                let text = std::fs::read_to_string(file.path()).unwrap();
                write(project.root(), &to.replace("//", "/"), &text);
            }
        }
        let said = good(&project, "check", json!({ "path": "flow" })).await;
        assert_eq!(said, json!({ "problems": [], "findings": [] }), "{name}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_clip_says_which_workbook_it_has_rows_from_and_in_which_scene() {
    let project = drawn().await;
    let files = project.module.files().unwrap();
    assert_eq!(files.uses(&project.engine, "c").unwrap(), []);
    let range = json!({
        "format": "sheet-range.v1", "name": "wait",
        "source": { "workbook": "plan.sheet", "range": "Wait!A1:B2", "hash": "h1" },
        "columns": [{ "key": "month", "label": "Month" }, { "key": "days", "label": "Days" }],
        "rows": [["January", 14], ["April", 16]],
    });
    write(project.root(), "plan.sheet/publish/wait.json", &range.to_string());
    let args = json!({ "path": "c", "file": "wait.json", "from": "plan.sheet/publish/wait.json",
        "scene": "title", "chart": "BarChart" });
    good(&project, "bind_data", args).await;
    project.engine.docs.flush("motion:c").await.unwrap();

    let place = Place { at: "title".into(), words: "scene 1".into() };
    let one = Use {
        kind: Some("sheet".into()),
        path: "plan.sheet".into(),
        view: Some("Wait!A1:B2".into()),
        how: How::Copied,
        place: Some(place),
    };
    assert_eq!(files.uses(&project.engine, "c").unwrap(), [one]);
    // Rows that cannot be read may be from it too.
    write(project.root(), "c/data/other.json", "<<<<<<<");
    assert_eq!(files.uses(&project.engine, "c"), None);
}
