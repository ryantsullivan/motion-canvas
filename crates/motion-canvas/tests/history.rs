//! One undo stack across everyone who changes a clip.

mod support;

use std::time::Duration;

use motion_canvas::history::{Author, Depth};
use serde_json::json;
use support::{CLIP, CODE, Project, change, until, write};

#[tokio::test(flavor = "multi_thread")]
async fn undo_takes_back_the_latest_change_whoever_made_it() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let history = project.module.store().history(doc).unwrap();
    assert_eq!(history.undo(), None);
    // That a person changed the clip stays true whatever is undone.
    let now = || {
        let mut contents = project.contents(doc);
        contents.clip.touched = false;
        contents
    };
    let start = now();

    change(&project, doc, "claude", |c| c.clip.scenes[0].seconds = 9.0);
    let after_claude = now();
    change(&project, doc, "peer:7", |c| {
        c.timelines.get_mut("title").unwrap()["tracks"]["bar"]["x"] = json!([[0, 5]]);
        c.clip.scenes.swap(0, 1);
    });
    let after_person = now();
    project.engine.docs.flush("motion:c").await.unwrap();
    write(project.root(), "c/scenes/title.tsx", &CODE.replace("Fifteen", "Fourteen"));
    until(|| history.depth().undo == 3).await;

    // One of Claude's is not taken back from under what came after it.
    assert_eq!(history.undo_by(Author::Claude), None);
    assert_eq!(history.depth().undo, 3);
    let taken = history.undo().unwrap();
    assert_eq!((taken.author, taken.scenes), (Author::Files, vec!["title".to_string()]));
    assert_eq!(now(), after_person);
    assert_eq!(history.undo().unwrap().author, Author::Person);
    assert_eq!(now(), after_claude);
    assert_eq!(history.undo_by(Author::Claude).unwrap().author, Author::Claude);
    assert_eq!(now(), start);
    assert_eq!(history.depth(), Depth { undo: 0, redo: 3 });

    assert_eq!(history.redo().unwrap().author, Author::Claude);
    assert_eq!(history.redo().unwrap().author, Author::Person);
    assert_eq!(now(), after_person);
    // An undo is saved like any other change.
    project.engine.docs.flush("motion:c").await.unwrap();
    assert_eq!(project.text("c/scenes/title.tsx"), CODE);

    // A new change ends what could be done again.
    change(&project, doc, "claude", |c| c.clip.title = "Other".into());
    assert_eq!(history.depth(), Depth { undo: 3, redo: 0 });
    assert_eq!(history.redo(), None);
}

#[tokio::test(flavor = "multi_thread")]
async fn typing_and_dragging_are_one_step_each() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let history = project.module.store().history(doc).unwrap();
    let drag = |peer: &str, x: i32| {
        change(&project, doc, peer, |c| {
            c.timelines.get_mut("title").unwrap()["tracks"]["bar"]["x"] = json!([[0, x]])
        });
    };
    (1..20).for_each(|x| drag("peer:1", x));
    assert_eq!(history.depth().undo, 1);
    // Another person, another thing, another time and each tool call are steps of their own.
    drag("peer:2", 30);
    change(&project, doc, "peer:2", |c| c.clip.title = "T".into());
    assert_eq!(history.depth().undo, 3);
    tokio::time::sleep(Duration::from_millis(800)).await;
    change(&project, doc, "peer:2", |c| c.clip.title = "To".into());
    change(&project, doc, "claude", |c| c.clip.title = "Tw".into());
    change(&project, doc, "claude", |c| c.clip.title = "Two".into());
    assert_eq!(history.depth().undo, 6);
    for _ in 0..5 {
        history.undo().unwrap();
    }
    assert_eq!(project.contents(doc).timelines["title"]["tracks"]["bar"]["x"], json!([[0, 19]]));
    // What is dragged right after an undo does not become part of the step before it.
    drag("peer:1", 40);
    assert_eq!(history.depth(), Depth { undo: 2, redo: 0 });
    history.undo().unwrap();
    history.undo().unwrap();
    assert_eq!(project.contents(doc).clip.title, "Onboarding");
}

#[tokio::test(flavor = "multi_thread")]
async fn what_changes_nothing_is_no_step() {
    let project = Project::new();
    let live = project.live().await;
    let history = project.module.store().history(live.doc()).unwrap();
    // The same clip, written another way.
    let value: serde_json::Value = serde_json::from_str(CLIP).unwrap();
    write(project.root(), "c/clip.json", &value.to_string());
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert_eq!(history.depth(), Depth { undo: 0, redo: 0 });
}

#[tokio::test(flavor = "multi_thread")]
async fn an_id_for_a_comment_is_no_step_and_stays_after_an_undo() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let history = project.module.store().history(doc).unwrap();
    let file = "scenes/title.tsx";
    let code = || project.contents(doc).files[file].clone();
    let put = |origin: &str, source: String| {
        change(&project, doc, origin, |c| drop(c.files.insert(file.into(), source)));
    };
    let bare = CODE.replacen(" data-dc-id=\"title\"", "", 1);
    assert_ne!(bare, CODE);
    put("claude", bare.clone());
    put("claude", format!("{bare}// More\n"));
    history.undo().unwrap();
    let depth = history.depth();

    put("peer:1", CODE.into());
    assert_eq!(history.depth(), depth, "it is no step, and what can be done again stays");
    assert!(!history.touched());
    history.redo().unwrap();
    assert_eq!(code(), format!("{CODE}// More\n"));
    history.undo().unwrap();
    assert_eq!(code(), CODE);

    put("peer:1", CODE.replace("Fifteen", "Fourteen"));
    assert!(history.touched());
    history.forget();
    assert!(!history.touched(), "a new clip has been changed by nobody");
}
