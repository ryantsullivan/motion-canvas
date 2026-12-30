//! The templates that ship with the plugin, and a clip that starts from one.

mod support;

use canvas_engine::kits::KitSearch;
use motion_canvas::kit::Kits;
use motion_canvas::templates;
use serde_json::{Value, json};
use support::{Project, starter, write};

async fn from(project: &Project, template: &str) -> Value {
    let path = format!("clips/{template}");
    let args = json!({ "path": path, "title": "Ours", "template": template });
    let (ok, made) = project.call("new_clip", args).await;
    assert!(ok, "{template}: {made}");
    made
}

/// They are the first thing that people see, so nothing in them may be left to repair.
#[tokio::test(flavor = "multi_thread")]
async fn every_template_is_a_finished_clip() {
    let project = Project::new();
    let kits = Kits { starter: Some(starter()), search: KitSearch::default() };
    assert_eq!(templates::all().len(), 6);
    for template in templates::all() {
        let clip = templates::read(&kits, &template.id).unwrap().clip;
        assert!(clip.scenes.iter().any(|scene| scene.id == template.cover), "{}", template.id);
        let made = from(&project, &template.id).await;
        assert_eq!(made["problems"], json!([]), "{}", template.id);
        for scene in made["scenes"].as_array().unwrap() {
            assert_eq!((&scene["built"], &scene["asInTemplate"]), (&json!(true), &json!(true)));
            assert_ne!(scene["words"], json!(null), "{}", template.id);
        }
        let (_, checked) = project.call("check", json!({ "path": made["path"] })).await;
        let findings = checked["findings"].as_array().unwrap();
        assert!(findings.iter().all(|found| found["kind"] == "template"), "{checked}");
        let scenes = findings.iter().filter(|found| found.get("scene").is_some());
        assert_eq!(scenes.count(), clip.scenes.len(), "{checked}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_clip_from_a_template_is_the_persons_own() {
    let project = Project::new();
    let args = json!({
        "path": "clips/boats", "title": "Why we need a ramp", "claim": "The ramp pays for itself.",
        "audience": "The board", "template": "data-story", "fps": 60,
    });
    let (ok, made) = project.call("new_clip", args).await;
    assert!(ok, "{made}");
    let on_disk: Value = serde_json::from_str(&project.text("clips/boats/clip.json")).unwrap();
    assert_eq!(on_disk["title"], "Why we need a ramp");
    assert_eq!(on_disk["claim"], "The ramp pays for itself.");
    assert_eq!(on_disk["brief"], json!({ "audience": "The board" }));
    assert_eq!((&on_disk["template"]["id"], &on_disk["fps"]), (&json!("data-story"), &json!(60)));
    assert!(project.text("clips/boats/script.md").starts_with("# Why we need a ramp\n"));
    assert!(project.text("clips/boats/data/passengers.csv").contains(','));

    let findings = |checked: Value| -> Vec<String> {
        let found = checked["findings"].as_array().unwrap().clone();
        found.iter().map(|found| found["message"].as_str().unwrap().to_string()).collect()
    };
    let all = json!({ "path": "clips/boats" });
    let before = findings(project.call("check", all.clone()).await.1);
    assert!(before.iter().any(|it| it.contains("`data/passengers.csv` came with")), "{before:?}");
    assert!(!before.iter().any(|it| it.contains("claim")), "{before:?}");
    let all_of_it =
        "the drawing, the words on the card and the narration still come from the template";
    assert!(before.iter().any(|it| it.contains(all_of_it)), "{before:?}");

    // A scene that somebody rewrites is no longer the template's, and a copy of one still is.
    let scene = &made["scenes"][0]["id"];
    let args = json!({ "path": "clips/boats", "scene": scene });
    let (_, read) = project.call("read_scene", args).await;
    let source = read["source"].as_str().unwrap().replace("people took", "guests took");
    assert_ne!(read["source"], json!(source));
    let args = json!({
        "path": "clips/boats", "scene": scene, "source": source, "version": read["version"],
    });
    let (ok, why) = project.call("write_scene", args).await;
    assert!(ok, "{why}");
    let (_, outline) = project.call("outline", json!({ "path": "clips/boats" })).await;
    assert_eq!(outline["scenes"][0].get("asInTemplate"), None);
    assert_eq!(outline["scenes"][1]["asInTemplate"], true);
    let after = findings(project.call("check", all).await.1);
    let first = after.iter().find(|it| it.contains(scene.as_str().unwrap())).unwrap();
    assert!(first.contains("narration") && !first.contains("drawing"), "{first}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_template_is_refused_where_it_does_not_fit() {
    let project = Project::new();
    write(project.root(), "taken/script.md", "Mine.\n");
    let scenes = json!([{ "name": "A", "seconds": 1 }]);
    for (args, why) in [
        (json!({ "path": "x", "title": "T", "template": "nope" }), "`template` must be one of"),
        (
            json!({ "path": "x", "title": "T", "template": "explainer", "shape": "9:16" }),
            "drawn for 16:9",
        ),
        (
            json!({ "path": "x", "title": "T", "template": "explainer", "scenes": scenes }),
            "brings its own scenes",
        ),
        (json!({ "path": "taken", "title": "T", "template": "explainer" }), "holds files"),
    ] {
        let (ok, said) = project.call("new_clip", args).await;
        assert!(!ok && said.as_str().unwrap().contains(why), "{said}");
    }
    assert!(!project.root().join("x").exists());
    assert_eq!(project.text("taken/script.md"), "Mine.\n");
    assert!(!project.root().join("taken/clip.json").exists());
    let left = std::fs::read_dir(project.root().join("taken/scenes"));
    assert!(left.map_or(0, Iterator::count) == 0);
}

/// Also one that a later release has changed, and one with another id.
#[tokio::test(flavor = "multi_thread")]
async fn what_was_made_up_is_known_without_the_template() {
    let project = Project::new();
    from(&project, "title-card").await;
    let manifest = project.text("clips/title-card/clip.json");
    let code = project.text("clips/title-card/scenes/closing.tsx");
    write(project.root(), "copy/clip.json", &manifest.replace("\"closing\"", "\"closing-2\""));
    write(project.root(), "copy/scenes/closing-2.tsx", &code);
    let (ok, outline) = project.call("outline", json!({ "path": "copy" })).await;
    assert!(ok, "{outline}");
    let scenes = outline["scenes"].as_array().unwrap();
    let copy = scenes.iter().find(|scene| scene["id"] == "closing-2").unwrap();
    assert_eq!(copy["asInTemplate"], true);
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn a_template_is_not_written_through_a_link() {
    let project = Project::new();
    let elsewhere = tempfile::tempdir().unwrap();
    std::fs::create_dir(project.root().join("x")).unwrap();
    std::os::unix::fs::symlink(elsewhere.path(), project.root().join("x/scenes")).unwrap();
    let args = json!({ "path": "x", "title": "T", "template": "explainer" });
    let (ok, said) = project.call("new_clip", args).await;
    assert!(!ok && said.as_str().unwrap().contains("outside the project"), "{said}");
    assert_eq!(std::fs::read_dir(elsewhere.path()).unwrap().count(), 0);
    assert!(!project.root().join("x/clip.json").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_template_fills_the_empty_clip_that_the_person_came_from() {
    let project = Project::new();
    let made = r#"{ "title": "Harbor day", "shape": "16:9" }"#;
    let (status, made) = project.ask_json("POST /api/motion/clips", made).await;
    assert_eq!((status, &made["path"]), (200, &json!("clips/harbor-day")), "{made}");
    // The page has it open.
    let live = project.engine.docs.open("motion:clips/harbor-day").await.unwrap();
    let fill =
        json!({ "title": "Harbor day", "template": "title-card", "over": "clips/harbor-day" });
    let (status, filled) = project.ask_json("POST /api/motion/clips", &fill.to_string()).await;
    assert_eq!((status, &filled["path"]), (200, &json!("clips/harbor-day")), "{filled}");
    let on_disk: Value = serde_json::from_str(&project.text("clips/harbor-day/clip.json")).unwrap();
    assert_eq!(on_disk["title"], "Harbor day");
    let scenes = on_disk["scenes"].as_array().unwrap().len();
    assert!(scenes > 0);
    assert_eq!(project.contents(live.doc()).clip.scenes.len(), scenes);

    // What has something in it by now stays, and the new clip goes beside it.
    let (_, beside) = project.ask_json("POST /api/motion/clips", &fill.to_string()).await;
    assert_eq!(beside["path"], "clips/harbor-day-2");
}
