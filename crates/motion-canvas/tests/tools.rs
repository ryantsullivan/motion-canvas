//! Claude's tools, the page's routes and the hook after an edit.

mod support;

use motion_canvas::hooks::post_tool_use;
use serde_json::{Value, json};
use support::{CLIP, Project, write};

#[tokio::test(flavor = "multi_thread")]
async fn makes_a_clip_from_a_storyboard() {
    let project = Project::new();
    write(project.root(), ".canvas/config.json", r#"{"kit":"acme"}"#);
    let (ok, made) = project
        .call(
            "new_clip",
            json!({
                "path": "clips/days/", "title": "Fifteen days", "claim": "Access takes too long.",
                "audience": "Team leads", "seconds": 12, "shape": "9:16", "fps": 60,
                "scenes": [
                    { "name": "The wait", "seconds": 4, "words": "15 days", "picture": "A long bar" },
                    { "name": "The wait", "seconds": 3.5 },
                    { "name": "¿…?", "seconds": 1 },
                ],
            }),
        )
        .await;
    assert!(ok, "{made}");
    assert_eq!(made["path"], "clips/days");
    assert_eq!((&made["seconds"], &made["frames"]), (&json!(8.5), &json!(510)));
    let ids: Vec<_> = made["scenes"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(ids, ["the-wait", "the-wait-2", "scene"]);
    assert_eq!(made["scenes"][1]["startsAt"], json!(4.0));
    assert_eq!(made["scenes"][0]["built"], false);
    assert_eq!((&made["kit"], &made["shownWithKit"]), (&json!("acme"), &json!("starter")));
    assert!(made["problems"][0].as_str().unwrap().contains("`acme` is not installed"));
    assert_eq!(made.get("link"), None);
    let on_disk: Value = serde_json::from_str(&project.text("clips/days/clip.json")).unwrap();
    assert_eq!(on_disk["size"], json!({ "width": 1080, "height": 1920 }));
    assert_eq!(on_disk["brief"], json!({ "audience": "Team leads", "seconds": 12 }));
    assert_eq!(project.text("clips/days/.gitignore"), "/build/\n");

    let (ok, why) = project.call("new_clip", json!({ "path": "clips/days", "title": "T" })).await;
    assert!(!ok && why.as_str().unwrap().contains("already"), "{why}");
    let (_, all) = project.call("list_clips", json!({})).await;
    assert_eq!(
        all["clips"],
        json!([
            { "path": "c", "title": "Onboarding", "scenes": 2, "seconds": 7.5 },
            { "path": "clips/days", "title": "Fifteen days", "scenes": 3, "seconds": 8.5 },
        ])
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn refuses_what_would_not_be_a_clip() {
    let project = Project::new();
    for (args, why) in [
        (json!({ "path": "../out", "title": "T" }), "must be a folder inside the project"),
        (json!({ "path": ".hidden", "title": "T" }), "must be a folder inside the project"),
        (json!({ "path": "x", "title": " " }), "Give the clip a title"),
        (json!({ "path": "x", "title": "T", "shape": "3:2" }), "`shape` must be one of"),
        (json!({ "path": "x", "title": "T", "fps": 25 }), "`fps` must be one of 30, 60"),
        (json!({ "path": "x", "title": "T", "scenes": [{ "name": "A" }] }), "how many `seconds`"),
        (
            json!({ "path": "x", "title": "T", "scenes": [{ "name": "A", "seconds": 0 }] }),
            "must be longer than 0",
        ),
        (
            json!({ "path": "x", "title": "T", "scenes": [{ "id": "A B", "name": "A", "seconds": 1 }] }),
            "must be 1 to 64",
        ),
    ] {
        let (ok, said) = project.call("new_clip", args).await;
        assert!(!ok && said.as_str().unwrap().contains(why), "{said}");
    }
    assert!(!project.root().join("x").exists());
    let (ok, said) = project.call("open_clip", json!({ "path": "x" })).await;
    assert!(!ok && said.as_str().unwrap().contains("There is no clip at `x`"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
async fn reads_the_outline_and_then_a_scene() {
    let project = Project::new();
    let (_, outline) = project.call("outline", json!({ "path": "./c/clip.json" })).await;
    assert_eq!(outline["scenes"][0]["tracks"], json!(["title", "bar"]));
    assert_eq!(outline["scenes"][1]["built"], false);
    assert_eq!(outline["files"], json!(["script.md"]));
    let problems = outline["problems"].as_array().unwrap();
    assert!(problems.len() == 1 && problems[0].as_str().unwrap().contains("`bar` has a track"));
    assert!(!outline.to_string().contains("Fifteen"), "the outline holds no code");

    let (_, scene) = project.call("read_scene", json!({ "path": "c", "scene": "title" })).await;
    assert_eq!(scene["version"], outline["scenes"][0]["version"]);
    assert_eq!(scene["elements"][0]["id"], "title");
    assert_eq!(scene["elements"][0]["fixed"], true);
    assert_eq!(scene["timeline"]["tracks"]["bar"]["x"][1], json!([2.5, 120, "out"]));
    let (_, scene) = project.call("read_scene", json!({ "path": "c", "scene": "chart" })).await;
    assert_eq!(scene["source"], Value::Null);
    let (ok, why) = project.call("read_scene", json!({ "path": "c", "scene": "x" })).await;
    assert!(!ok && why.as_str().unwrap().contains("The clip has `title`, `chart`"), "{why}");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_page_can_undo() {
    let project = Project::new();
    let live = project.live().await;
    support::change(&project, live.doc(), "claude", |c| c.clip.title = "Other".into());
    let send = |request, body| project.ask_json(request, body);
    let depth = send("GET /api/motion/history?path=c", "").await;
    assert_eq!(depth, (200, json!({ "undo": 1, "redo": 0 })));
    let undone = send("POST /api/motion/undo", r#"{"path":"c"}"#).await;
    let taken = json!({ "author": "claude", "scenes": [] });
    assert_eq!(undone, (200, json!({ "taken": taken, "left": { "undo": 0, "redo": 1 } })));
    assert_eq!(project.contents(live.doc()).clip.title, "Onboarding");
    let nothing = send("POST /api/motion/undo", r#"{"path":"c"}"#).await;
    assert_eq!(nothing.1["taken"], Value::Null);
    assert_eq!(send("POST /api/motion/redo", r#"{"path":"c"}"#).await.1["taken"], taken);
    assert_eq!(send("POST /api/motion/undo", r#"{"path":"gone"}"#).await.0, 404);
}

#[test]
fn an_edit_that_breaks_a_clip_is_told() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    support::write_clip(root);
    let said = |file: &str| {
        let input = json!({ "tool_input": { "file_path": root.join(file) } });
        post_tool_use(&input, root)
            .map(|v| v["hookSpecificOutput"]["additionalContext"].as_str().unwrap().to_string())
    };
    for fine in ["c/clip.json", "c/scenes/title.tsx", "c/scenes/title.timeline.json", "c/script.md"]
    {
        assert_eq!(said(fine), None, "{fine}");
    }
    write(root, "c/scenes/title.tsx", "export default () => <h1>");
    assert!(said("c/scenes/title.tsx").unwrap().contains("does not compile"));
    write(root, "c/scenes/title.timeline.json", r#"{"tracks":{}}"#);
    assert!(said("c/scenes/title.timeline.json").unwrap().contains("has to be 1"));
    let late = r#"{"version":1,"tracks":{"title":{"enter":{"at":9,"dur":1}}}}"#;
    write(root, "c/scenes/title.timeline.json", late);
    assert!(said("c/scenes/title.timeline.json").unwrap().contains("`title`, `enter`: "));
    write(root, "c/scenes/extra.tsx", "export default () => <p />;");
    assert!(said("c/scenes/extra.tsx").unwrap().contains("`extra` is not in `scenes`"));
    write(root, "c/clip.json", &CLIP.replace("4.5", "-1"));
    assert!(said("c/clip.json").unwrap().contains("must be longer than 0"));
    write(root, "c/clip.json", "{");
    assert!(said("c/clip.json").unwrap().contains("cannot be opened after this edit"));
    // A scene is spoken for also while clip.json is broken.
    assert!(said("c/scenes/title.tsx").unwrap().contains("does not compile"));
    // Another tool's file of that name is none of ours.
    write(root, "other/clip.json", "[]");
    assert_eq!(said("other/clip.json"), None);
    assert_eq!(said("gone/clip.json"), None);
}

/// The example is what `docs/FORMAT.md` points to, so it has to open without a word.
#[tokio::test(flavor = "multi_thread")]
async fn the_example_is_a_sound_clip() {
    let project = Project::new();
    let example = std::path::Path::new(&std::env::var_os("CARGO_MANIFEST_DIR").unwrap())
        .join("../../examples");
    let example = example.join("quick-access");
    for file in [
        "clip.json",
        "script.md",
        "captions/en.json",
        "data/days.csv",
        "scenes/the-wait.tsx",
        "scenes/the-wait.timeline.json",
    ] {
        let text = std::fs::read_to_string(example.join(file)).unwrap();
        write(project.root(), &format!("clips/example/{file}"), &text);
    }
    let (_, outline) = project.call("outline", json!({ "path": "clips/example" })).await;
    assert_eq!(outline["problems"], json!([]));
    assert_eq!(outline["files"], json!(["captions/en.json", "data/days.csv", "script.md"]));
    let (_, scene) =
        project.call("read_scene", json!({ "path": "clips/example", "scene": "the-wait" })).await;
    let elements: Vec<_> = scene["elements"].as_array().unwrap().iter().map(|e| &e["id"]).collect();
    for moving in scene["timeline"]["tracks"].as_object().unwrap().keys() {
        assert!(elements.contains(&&json!(moving)), "{moving} is not in the scene");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_clip_is_new_also_where_a_deleted_one_is_still_open() {
    let project = Project::new();
    let live = project.live().await;
    support::change(&project, live.doc(), "claude", |c| c.clip.title = "Older".into());
    std::fs::remove_dir_all(project.root().join("c")).unwrap();
    let scenes = json!([{ "id": "title", "name": "Start", "seconds": 2 }]);
    let args = json!({ "path": "c", "title": "Another", "scenes": scenes });
    let (ok, made) = project.call("new_clip", args).await;
    assert!(ok, "{made}");
    project.engine.docs.flush("motion:c").await.unwrap();
    let (_, outline) = project.call("outline", json!({ "path": "c" })).await;
    for out in [made, outline] {
        assert_eq!((&out["title"], &out["scenes"][0]["built"]), (&json!("Another"), &json!(false)));
        assert_eq!((&out["files"], &out["problems"]), (&json!([]), &json!([])));
    }
    assert!(!project.root().join("c/scenes/title.tsx").exists());
    // Undo does not lead back into the clip that is gone.
    let history = project.module.store().history(live.doc()).unwrap();
    assert_eq!((history.depth().undo, history.depth().redo), (0, 0));
    // What Claude writes there next is seen.
    write(project.root(), "c/scenes/title.tsx", support::CODE);
    let (_, outline) = project.call("outline", json!({ "path": "c" })).await;
    assert_eq!(outline["scenes"][0]["built"], true);
}

#[cfg(windows)]
#[tokio::test]
async fn a_name_that_windows_changes_makes_no_clip() {
    let project = Project::new();
    std::fs::create_dir(project.root().join("clips")).unwrap();
    for (path, why) in [
        ("Clips/intro", "for `clips/intro`"),
        ("clips/intro.", "ends with a dot"),
        ("clips/con", "`CON`"),
    ] {
        let args =
            json!({ "path": path, "title": "Intro", "scenes": [{ "name": "One", "seconds": 2 }] });
        let (ok, said) = project.call("new_clip", args).await;
        assert!(!ok && said.as_str().unwrap().contains(why), "{path}: {said}");
    }
    assert_eq!(std::fs::read_dir(project.root().join("clips")).unwrap().count(), 0);
}
