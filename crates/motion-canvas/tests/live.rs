//! A clip's folder and its live document, kept in step by a real engine.

mod support;

use canvas_engine::Persist;
use canvas_engine::yrs::{Doc, Transact};
use motion_canvas::live;
use motion_canvas::store::ClipStore;
use serde_json::{Value, json};
use support::{CLIP, CODE, Project, TIMELINE, change, until, write, write_clip};

fn json(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn only_what_changed_is_written() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let read = project.contents(doc);
    assert_eq!(read.clip.scenes.len(), 2);
    assert_eq!(read.files["scenes/title.tsx"], CODE);

    // A drag on the timeline is a change of the timeline alone.
    change(&project, doc, "claude", |c| {
        c.timelines.get_mut("title").unwrap()["tracks"]["bar"]["x"][1][1] = json!(90);
    });
    project.engine.docs.flush("motion:c").await.unwrap();
    assert_eq!(project.text("c/clip.json"), CLIP);
    assert_eq!(project.text("c/scenes/title.tsx"), CODE);
    let mut expected = json(TIMELINE);
    expected["tracks"]["title"]["enter"]["dur"] = json!(0.6);
    expected["tracks"]["bar"]["x"] = json!([[2, 0], [2.5, 90, "out"]]);
    let written = project.text("c/scenes/title.timeline.json");
    assert_eq!(json(&written), expected);
    // In the order the file had them.
    assert!(written.find("\"title\"") < written.find("\"bar\""), "{written}");

    // And a longer scene one of clip.json alone, which keeps what is not known.
    change(&project, doc, "claude", |c| c.clip.scenes[1].seconds = 6.0);
    project.engine.docs.flush("motion:c").await.unwrap();
    let mut expected = json(CLIP);
    expected["scenes"][1]["seconds"] = json!(6);
    let written = json(&project.text("c/clip.json"));
    assert_eq!(written["scenes"], expected["scenes"]);
    assert_eq!(written["theirs"].to_string(), r#"{"b":1,"a":2}"#);
}

#[tokio::test(flavor = "multi_thread")]
async fn edits_on_disk_reach_the_open_clip_and_keep_what_is_not_saved() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    // Not saved yet when the files change.
    change(&project, doc, "peer:1", |c| {
        c.clip.scenes[0].seconds = 5.0;
        c.files.insert("script.md".into(), "ONE.\nTwo.\nThree.\nFour.\n".into());
        c.timelines.get_mut("title").unwrap()["tracks"]["bar"]["opacity"] = json!([[0, 1]]);
    });
    write(project.root(), "c/script.md", "One.\nTwo.\nThree.\nFOUR.\n");
    write(project.root(), "c/clip.json", &CLIP.replace("Onboarding", "Welcome"));
    write(project.root(), "c/scenes/title.timeline.json", &TIMELINE.replace("0.2", "0.4"));
    write(project.root(), "c/data/days.csv", "month,days\nMay,15\n");
    write(project.root(), "c/scenes/chart.tsx", "export default () => <svg />;\n");
    until(|| {
        let now = project.contents(doc);
        now.files.contains_key("data/days.csv")
            && now.files.contains_key("scenes/chart.tsx")
            && now.clip.title == "Welcome"
            && !live.has_unsaved_changes()
    })
    .await;
    let now = project.contents(doc);
    assert_eq!(now.clip.scenes[0].seconds, 5.0);
    assert_eq!(now.files["script.md"], "ONE.\nTwo.\nThree.\nFOUR.\n");
    let tracks = &now.timelines["title"]["tracks"];
    assert_eq!(tracks["title"]["enter"]["at"], json!(0.4));
    assert_eq!(tracks["bar"]["opacity"], json!([[0, 1]]));
    // A save can still be going on. It writes clip.json last.
    until(|| json(&project.text("c/clip.json"))["scenes"][0]["seconds"] == 5).await;
    assert_eq!(project.text("c/script.md"), now.files["script.md"]);

    std::fs::remove_file(project.root().join("c/data/days.csv")).unwrap();
    until(|| !project.contents(doc).files.contains_key("data/days.csv")).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_scene_that_goes_takes_its_files_and_undo_brings_them_back() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    change(&project, doc, "claude", |c| {
        c.clip.scenes.remove(0);
        c.timelines.clear();
        c.files.remove("scenes/title.tsx");
    });
    project.engine.docs.flush("motion:c").await.unwrap();
    let code = project.root().join("c/scenes/title.tsx");
    assert!(!code.exists());
    assert!(!project.root().join("c/scenes/title.timeline.json").exists());

    project.module.store().history(doc).unwrap().undo().unwrap();
    project.engine.docs.flush("motion:c").await.unwrap();
    assert_eq!(project.text("c/scenes/title.tsx"), CODE);
    assert_eq!(json(&project.text("c/clip.json")), json(CLIP_AS_WRITTEN));
    assert_eq!(project.contents(doc).clip.scenes[0].id, "title");
}

/// `CLIP` with the fields a save spells out.
const CLIP_AS_WRITTEN: &str = r#"{"version":1,"title":"Onboarding","kit":"starter","theme":"light",
"size":{"width":1920,"height":1080},"fps":30,"mode":"auto","scenes":[
{"id":"title","name":"Title","seconds":3},{"id":"chart","name":"Chart","seconds":4.5}],
"theirs":{"b":1,"a":2}}"#;

/// The store is called directly here, since the moment between the engine's merge and the write is
/// too short to hit from outside.
#[test]
fn a_file_written_during_a_save_is_kept_and_merged() {
    let dir = tempfile::tempdir().unwrap();
    write_clip(dir.path());
    let store = ClipStore::new(dir.path().into());
    let doc = Doc::new();
    store.load("c", &doc).unwrap();
    let edit = |edit: &dyn Fn(&mut live::Contents)| {
        let from = store.contents(&doc).unwrap();
        let mut to = from.clone();
        edit(&mut to);
        live::change(&mut doc.transact_mut(), &from, &to);
    };
    edit(&|c| c.clip.fps = 60);
    write(dir.path(), "c/clip.json", &CLIP.replace("Onboarding", "Welcome"));
    store.save("c", &doc).unwrap();
    let text = || std::fs::read_to_string(dir.path().join("c/clip.json")).unwrap();
    assert_eq!(
        (json(&text())["title"].clone(), json(&text())["fps"].clone()),
        (json!("Welcome"), json!(60))
    );

    // A file that cannot be read is left alone, and the rest is saved.
    write(dir.path(), "c/scenes/title.timeline.json", "<<<<<<< ours");
    edit(&|c| {
        c.clip.fps = 30;
        c.timelines.get_mut("title").unwrap()["tracks"]["bar"] = json!({});
    });
    let why = store.save("c", &doc).unwrap_err().to_string();
    assert!(
        why.starts_with("a change is not saved, because `scenes/title.timeline.json`"),
        "{why}"
    );
    assert_eq!(json(&text())["fps"], 30);
    let file = dir.path().join("c/scenes/title.timeline.json");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "<<<<<<< ours");
    assert_eq!(store.problems("c").len(), 1);

    // Once it can be read again, both sides are there.
    std::fs::write(&file, TIMELINE.replace("0.2", "0.4")).unwrap();
    store.merge_from_disk("c", &doc, &[]).unwrap();
    store.save("c", &doc).unwrap();
    let now = json(&std::fs::read_to_string(&file).unwrap());
    assert_eq!(
        now["tracks"],
        json!({ "title": { "enter": { "at": 0.4, "dur": 0.6 } }, "bar": {} })
    );
    assert_eq!(store.problems("c"), Vec::<String>::new());
}

#[test]
fn a_clip_that_cannot_be_read_does_not_open() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "c/clip.json", r#"{"version":7}"#);
    let store = ClipStore::new(dir.path().into());
    let why = store.load("c", &Doc::new()).unwrap_err().to_string();
    assert!(why.contains("newer motion-canvas (version 7)"), "{why}");
}

#[cfg(unix)]
#[test]
fn nothing_outside_the_project_is_read_or_written() {
    let dir = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    write_clip(dir.path());
    write(outside.path(), "secret.csv", "a,b\n");
    std::fs::create_dir_all(dir.path().join("c/data")).unwrap();
    let link = dir.path().join("c/data/secret.csv");
    std::os::unix::fs::symlink(outside.path().join("secret.csv"), link).unwrap();
    let store = ClipStore::new(dir.path().into());
    let doc = Doc::new();
    store.load("c", &doc).unwrap();
    assert!(!store.contents(&doc).unwrap().files.contains_key("data/secret.csv"));
    assert!(store.problems("c")[0].contains("leads outside the project"));
}

/// A store on the clip at `c`, with no engine around it.
struct Alone {
    dir: tempfile::TempDir,
    store: ClipStore,
    doc: Doc,
}

impl Alone {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        write_clip(dir.path());
        let (store, doc) = (ClipStore::new(dir.path().into()), Doc::new());
        store.load("c", &doc).unwrap();
        Self { dir, store, doc }
    }

    fn now(&self) -> live::Contents {
        self.store.contents(&self.doc).unwrap()
    }

    fn edit(&self, edit: impl FnOnce(&mut live::Contents)) {
        let from = self.now();
        let mut to = from.clone();
        edit(&mut to);
        live::change(&mut self.doc.transact_mut(), &from, &to);
    }

    /// Add a scene `new` with code and a track.
    fn add_scene(&self) {
        self.edit(|c| {
            let mut scene = c.clip.scenes[0].clone();
            scene.id = "new".into();
            c.clip.scenes.push(scene);
            c.files.insert("scenes/new.tsx".into(), "NEW\n".into());
            c.timelines.insert("new".into(), c.timelines["title"].clone());
        });
    }

    fn text(&self, file: &str) -> String {
        std::fs::read_to_string(self.dir.path().join("c").join(file)).unwrap()
    }
}

#[test]
fn a_new_scene_keeps_its_files_when_clip_json_changes_during_the_save() {
    for there in [CLIP.replace("Onboarding", "Welcome"), "<<<<<<< ours".into()] {
        let clip = Alone::new();
        clip.add_scene();
        write(clip.dir.path(), "c/clip.json", &there);
        let saved = clip.store.save("c", &clip.doc).is_ok();
        assert_eq!(saved, there.starts_with('{'));
        clip.store.merge_from_disk("c", &clip.doc, &[]).unwrap();
        // Typing goes on before the scene is in clip.json.
        clip.edit(|c| drop(c.files.insert("scenes/new.tsx".into(), "NEWER\n".into())));
        if !saved {
            write(clip.dir.path(), "c/clip.json", &CLIP.replace("Onboarding", "Welcome"));
        }
        clip.store.merge_from_disk("c", &clip.doc, &[]).unwrap();
        clip.store.save("c", &clip.doc).unwrap();
        assert_eq!(clip.now().files["scenes/new.tsx"], "NEWER\n");
        assert_eq!(clip.text("scenes/new.tsx"), "NEWER\n");
        assert_eq!(clip.now().timelines["new"], clip.now().timelines["title"]);
        let written = json(&clip.text("clip.json"));
        assert_eq!(
            (&written["title"], &written["scenes"][2]["id"]),
            (&json!("Welcome"), &json!("new"))
        );
    }
}

#[test]
fn a_file_left_from_a_scene_that_is_gone_does_not_replace_a_new_one() {
    let clip = Alone::new();
    write(clip.dir.path(), "c/scenes/new.tsx", "OLD\n");
    clip.add_scene();
    clip.store.save("c", &clip.doc).unwrap();
    assert_eq!(
        (clip.now().files["scenes/new.tsx"].as_str(), &*clip.text("scenes/new.tsx")),
        ("NEW\n", "NEW\n")
    );
}

#[test]
fn a_text_too_large_to_open_again_is_not_written() {
    let clip = Alone::new();
    clip.edit(|c| drop(c.files.insert("script.md".into(), "a line\n".repeat(200_000))));
    let why = clip.store.save("c", &clip.doc).unwrap_err().to_string();
    assert!(why.contains("`script.md` is now larger than 1 MB"), "{why}");
    assert_eq!(clip.text("script.md"), "One.\nTwo.\nThree.\nFour.\n");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_that_cannot_be_read_does_not_hold_up_the_rest() {
    let project = Project::new();
    write(project.root(), "c/data/rows.csv", &"1,2,3\n".repeat(200_000));
    let live = project.live().await;
    let doc = live.doc();
    write(project.root(), "c/scenes/title.tsx", &CODE.replace("Fifteen", "Fourteen"));
    until(|| project.contents(doc).files["scenes/title.tsx"].contains("Fourteen")).await;
    change(&project, doc, "peer:1", |c| c.clip.title = "Welcome".into());
    project.engine.docs.flush("motion:c").await.unwrap();
    assert_eq!(json(&project.text("c/clip.json"))["title"], "Welcome");
    assert!(
        project.module.store().problems("c")[0].contains("`data/rows.csv` is larger than 1 MB")
    );
}

#[test]
fn an_edit_on_disk_to_a_scene_being_removed_stays_on_disk() {
    let clip = Alone::new();
    clip.edit(|c| {
        c.clip.scenes.remove(0);
        c.files.remove("scenes/title.tsx");
        c.files.remove("script.md");
        c.timelines.clear();
    });
    write(clip.dir.path(), "c/scenes/title.tsx", "EDITED\n");
    write(clip.dir.path(), "c/script.md", "EDITED\n");
    clip.store.merge_from_disk("c", &clip.doc, &[]).unwrap();
    clip.store.save("c", &clip.doc).unwrap();
    assert_eq!(clip.text("scenes/title.tsx"), "EDITED\n");
    assert_eq!(clip.text("script.md"), "EDITED\n");
    assert!(!clip.dir.path().join("c/scenes/title.timeline.json").exists());
    assert_eq!(clip.now().clip.scenes.len(), 1);
}

#[test]
fn a_page_cannot_put_something_else_where_the_tracks_go() {
    use canvas_engine::yrs::{Map, WriteTxn};
    let clip = Alone::new();
    let before = clip.now();
    let mut txn = clip.doc.transact_mut();
    let timelines = txn.get_or_insert_map(live::TIMELINES);
    timelines.insert(&mut txn, "title/tracks", "5");
    drop(txn);
    assert_eq!(clip.now(), before);
}

#[test]
fn a_new_scene_that_could_not_be_saved_is_tried_again() {
    let clip = Alone::new();
    let file = clip.dir.path().join("c/scenes/new.tsx");
    std::fs::write(&file, [0xff, 0xfe]).unwrap();
    clip.add_scene();
    for _ in 0..2 {
        let why = clip.store.save("c", &clip.doc).unwrap_err().to_string();
        assert!(why.contains("`scenes/new.tsx` is not UTF-8"), "{why}");
    }
    assert_eq!(std::fs::read(&file).unwrap(), [0xff, 0xfe]);
    std::fs::remove_file(&file).unwrap();
    clip.store.merge_from_disk("c", &clip.doc, &[]).unwrap();
    clip.store.save("c", &clip.doc).unwrap();
    assert_eq!(clip.text("scenes/new.tsx"), "NEW\n");
}

#[test]
fn a_page_with_more_decimals_than_the_file_is_no_race() {
    let clip = Alone::new();
    clip.edit(|c| {
        let timeline = c.timelines.get_mut("title").unwrap();
        timeline["tracks"]["bar"]["x"] = json!([[0.123456, 7.123456]]);
    });
    for _ in 0..2 {
        clip.store.save("c", &clip.doc).unwrap();
        let written = json(&clip.text("scenes/title.timeline.json"));
        assert_eq!(written["tracks"]["bar"]["x"], json!([[0.123, 7.1235]]));
        clip.edit(|c| c.clip.title += "!");
    }
}

#[test]
fn a_track_that_cannot_be_written_does_not_hold_up_the_others() {
    let clip = Alone::new();
    clip.add_scene();
    clip.edit(|c| {
        for scene in ["title", "new"] {
            let tracks = &mut c.timelines.get_mut(scene).unwrap()["tracks"];
            tracks["bar"]["x"] = json!("far");
            tracks["title"]["enter"]["at"] = json!(1);
        }
    });
    for title in ["One", "Two"] {
        clip.edit(|c| c.clip.title = title.into());
        let why = clip.store.save("c", &clip.doc).unwrap_err().to_string();
        assert!(why.contains("because `scenes/title.timeline.json` is not valid"), "{why}");
        let tracks =
            |scene| json(&clip.text(&format!("scenes/{scene}.timeline.json")))["tracks"].clone();
        assert_eq!(tracks("title")["bar"], json!({ "x": [[2, 0], [2.5, 120, "out"]] }));
        assert_eq!(tracks("title")["title"]["enter"]["at"], 1);
        assert_eq!(tracks("new"), json!({ "title": { "enter": { "at": 1, "dur": 0.6 } } }));
        assert_eq!(json(&clip.text("clip.json"))["title"], title);
    }
    // The page still has what it wrote, and can put it right.
    clip.edit(|c| c.timelines.get_mut("title").unwrap()["tracks"]["bar"]["x"] = json!([[0, 5]]));
    clip.edit(|c| c.timelines.get_mut("new").unwrap()["tracks"]["bar"]["x"] = json!([[0, 5]]));
    clip.store.save("c", &clip.doc).unwrap();
    assert!(clip.text("scenes/new.timeline.json").contains("[[0, 5]]"));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_page_hears_that_a_damaged_clip_json_keeps_changes_out_and_can_save_over_it() {
    let project = Project::new();
    let live = project.live().await;
    let unsaved = async || {
        let (status, said) =
            project.ask("GET /api/motion/unsaved?path=c", "application/json", b"").await;
        assert_eq!(status, 200);
        serde_json::from_slice::<Value>(&said).unwrap()
    };
    assert_eq!(unsaved().await, Value::Null);
    let damaged = format!("<<<<<<< HEAD\n{CLIP}");
    write(project.root(), "c/clip.json", &damaged);
    change(&project, live.doc(), "peer:1", |c| c.clip.title = "Changed since".into());
    project.engine.docs.flush("motion:c").await.unwrap_err();
    let said = unsaved().await;
    assert_eq!(said["over"], true);
    assert!(said["why"].as_str().unwrap().contains("both sides of a git merge"), "{said}");
    assert!(said["ask"].as_str().unwrap().contains("Please repair the clip in c"), "{said}");

    let over = br#"{"path":"c"}"#;
    let (status, kept) = project.ask("POST /api/motion/unsaved", "application/json", over).await;
    assert_eq!(
        (status, json(std::str::from_utf8(&kept).unwrap())["kept"].clone()),
        (200, json!("clip.damaged.json"))
    );
    assert_eq!(project.text("c/clip.damaged.json"), damaged);
    assert_eq!(json(&project.text("c/clip.json"))["title"], "Changed since");
    assert_eq!(unsaved().await, Value::Null);
}

#[tokio::test(flavor = "multi_thread")]
async fn two_texts_that_a_page_still_had_are_both_kept_with_only_a_mark_of_the_code() {
    const TWO: &str = "export default function Title() {\n  return <svg><text>One</text><text>Two</text></svg>;\n}\n";
    // As the page and the engine make it: the length, and FNV-1a of the bytes.
    let mark = format!(
        "{}-{:x}",
        TWO.len(),
        TWO.bytes().fold(0x811c_9dc5_u32, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193))
    );
    let project = Project::new();
    write(project.root(), "c/scenes/title.tsx", TWO);
    let live = project.live().await;
    let words = |id: &str, text: &str| {
        json!({ "scene": "title", "mark": mark,
            "edits": [{ "op": "setText", "id": id, "text": text }] })
    };
    let leave = async |words: Value| {
        let body = json!({ "path": "c", "words": words }).to_string();
        project.ask_json("POST /api/motion/left", &body).await
    };
    let code = || project.contents(live.doc()).files["scenes/title.tsx"].clone();

    let both = json!([words("Title/svg/text", "First"), words("Title/svg/text:2", "Second")]);
    let (status, said) = leave(both).await;
    assert_eq!(status, 200, "{said}");
    assert!(code().contains("<text>First</text><text>Second</text>"), "{}", code());

    // The code is another now, so the same mark puts nothing in the wrong place.
    let (status, _) = leave(json!([words("Title/svg/text", "Late")])).await;
    assert_ne!(status, 200);
    assert!(!code().contains("Late"));
}
