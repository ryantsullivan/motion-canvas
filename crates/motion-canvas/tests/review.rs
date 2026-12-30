//! Comments on a clip and the changes that Claude suggests, through a real engine and its tools.

mod support;

use canvas_engine::yrs::Transact;
use canvas_talk::Status;
use motion_canvas::live::{self, Contents, Thread};
use serde_json::{Value, json};
use support::{CLIP, CODE, Project, TIMELINE, change, until, write};

fn thread(anchor: Value, body: &str) -> Thread {
    let comment = json!({ "id": "a", "author": { "kind": "person", "name": "Dana" }, "body": body,
        "createdAt": "2026-01-02T09:00:00Z", "toClaude": true });
    let thread = json!({ "version": 1, "anchor": anchor, "comments": [comment] });
    Thread::read(thread.to_string().as_bytes()).unwrap()
}

/// As the page does it.
fn comment(project: &Project, doc: &canvas_engine::yrs::Doc, id: &str, thread: Thread) {
    change(project, doc, "peer:1", |c| drop(c.threads.insert(id.into(), thread)));
}

async fn ok(project: &Project, name: &str, args: Value) -> Value {
    let (ok, out) = project.call(name, args).await;
    assert!(ok, "{name}: {out}");
    out
}

#[tokio::test(flavor = "multi_thread")]
async fn a_comment_goes_to_its_file_and_claude_answers_it() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let history = project.module.store().history(doc).unwrap();
    let anchor = json!({ "scene": "title", "from": 0.5, "to": 1.5, "elements": ["title"],
        "movedAt": 0.2, "quote": "Fifteen days" });
    comment(&project, doc, "t-1", thread(anchor, "Slower"));
    project.engine.docs.flush("motion:c").await.unwrap();
    let file: Value = serde_json::from_str(&project.text("c/comments/t-1.json")).unwrap();
    assert_eq!(file["comments"][0]["body"], "Slower");

    // The range moves with the element.
    change(&project, doc, "claude", |c| {
        c.timelines.get_mut("title").unwrap()["tracks"]["title"]["enter"]["at"] = json!(1);
    });
    let out = ok(&project, "get_feedback", json!({})).await;
    let request = &out["requests"][0];
    assert_eq!((&request["from"], &request["to"]), (&json!(1.3), &json!(2.3)), "{out}");
    assert_eq!((&request["name"], &request["code"][0]["line"]), (&json!("Title"), &json!(2)));
    assert_eq!(out["requests"].as_array().unwrap().len(), 1);
    let outline = ok(&project, "outline", json!({ "path": "c" })).await;
    assert!(outline["waiting"].as_str().unwrap().starts_with("1 for you"));

    let answer = json!({ "path": "c", "thread": "t-1", "body": "It takes a second longer." });
    ok(&project, "reply", answer).await;
    assert_eq!(ok(&project, "get_feedback", json!({})).await["requests"], json!([]));
    ok(&project, "resolve", json!({ "path": "c", "thread": "t-1" })).await;
    project.engine.docs.flush("motion:c").await.unwrap();
    let file: Value = serde_json::from_str(&project.text("c/comments/t-1.json")).unwrap();
    assert_eq!(
        (&file["status"], &file["comments"][1]["author"]["kind"]),
        (&json!("resolved"), &json!("claude"))
    );
    assert_eq!(file["comments"][1]["author"]["name"], "AI");
    assert!(!project.call("reply", json!({ "path": "c", "thread": "no", "body": "x" })).await.0);

    // What people say is no step of undo, and says nothing of who changed the clip.
    assert_eq!(history.depth().undo, 1);
    assert!(!project.contents(doc).clip.touched);

    // Two answers at once both stay, and one that came with a git pull is there too.
    let (one, two) = (thread(json!({}), "One"), thread(json!({}), "Two"));
    comment(&project, doc, "t-2", one.clone());
    project.engine.docs.flush("motion:c").await.unwrap();
    let mut pulled = one;
    pulled.comments.push({
        let mut c = two.comments[0].clone();
        c.id = "b".into();
        c
    });
    ok(&project, "reply", json!({ "path": "c", "thread": "t-2", "body": "Yes" })).await;
    write(project.root(), "c/comments/t-2.json", &String::from_utf8(pulled.to_file()).unwrap());
    until(|| project.contents(doc).threads["t-2"].comments.len() == 3).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn claude_waits_for_a_comment_and_gets_each_once() {
    let project = Project::new();
    let live = project.live().await;
    let wait = |sec: u32| json!({ "path": "c", "timeout_sec": sec });
    let (out, ()) = tokio::join!(ok(&project, "await_requests", wait(10)), async {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        comment(&project, live.doc(), "t-1", thread(json!({ "scene": "gone" }), "Why?"));
    });
    assert_eq!(out["requests"][0]["thread"], "t-1");
    assert!(out["requests"][0]["gone"].is_string());
    assert_eq!(ok(&project, "await_requests", wait(1)).await["timed_out"], true);
    // Closed and opened again, it is asked again.
    for status in [Status::Resolved, Status::Open] {
        project.engine.docs.flush("motion:c").await.unwrap();
        change(&project, live.doc(), "peer:1", |c| {
            c.threads.get_mut("t-1").unwrap().status = status;
        });
    }
    project.engine.docs.flush("motion:c").await.unwrap();
    assert_eq!(ok(&project, "await_requests", wait(1)).await["requests"][0]["thread"], "t-1");
    // One in a clip that nobody has open.
    write(project.root(), "d/clip.json", CLIP);
    let file = String::from_utf8(thread(json!({}), "Hello").to_file()).unwrap();
    write(project.root(), "d/comments/t-9.json", &file);
    write(project.root(), "d/comments/t-8.json", "{");
    let out = ok(&project, "get_feedback", json!({})).await;
    assert_eq!(out["requests"].as_array().unwrap().len(), 2);
    assert!(out["problems"][0].as_str().unwrap().contains("`comments/t-8.json` is not valid"));
}

fn suggestion(contents: &Contents) -> (&String, &clip_model::Suggestion) {
    contents.suggestions.iter().next().expect("there is a suggestion")
}

#[tokio::test(flavor = "multi_thread")]
async fn claude_suggests_once_the_person_has_changed_the_clip() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let slower = |mode: Option<&str>| {
        let mut args =
            json!({ "path": "c", "scene": "title", "seconds": 5, "reason": "Time to read" });
        if let Some(mode) = mode {
            args["mode"] = json!(mode);
        }
        args
    };
    let out =
        ok(&project, "set_timing", json!({ "path": "c", "scene": "title", "seconds": 4 })).await;
    assert!(out.get("suggestion").is_none(), "direct while Claude drafts: {out}");

    change(&project, doc, "peer:1", |c| c.clip.title = "Mine".into());
    project.engine.docs.flush("motion:c").await.unwrap();
    assert!(project.text("c/clip.json").contains("\"touched\": true"));

    let before = project.contents(doc);
    let out = ok(&project, "set_timing", slower(None)).await;
    let now = project.contents(doc);
    let (id, made) = suggestion(&now);
    assert_eq!(out["suggestion"], json!(id));
    assert_eq!((made.reason.as_str(), made.changes.len()), ("Time to read", 1));
    assert_eq!(now.clip, before.clip, "the clip is as it was");
    let outline = ok(&project, "outline", json!({ "path": "c" })).await;
    assert_eq!(outline["suggestions"][0]["scenes"], json!(["title"]));
    let read = json!({ "path": "c", "scene": "title", "suggestion": id });
    assert_eq!(ok(&project, "read_scene", read).await["scene"]["seconds"], 5);

    // Changed again, it stays one suggestion with both changes.
    let words = json!({ "path": "c", "scene": "title", "element": "title", "text": "Six days", "suggestion": id });
    ok(&project, "set_text", words).await;
    let now = project.contents(doc);
    assert_eq!(now.suggestions.len(), 1);
    assert_eq!(suggestion(&now).1.changes.len(), 2);
    assert_eq!(suggestion(&now).1.reason, "Time to read");

    // What only adds, and what was asked for, is made at once.
    let add = json!({ "path": "c", "add": [{ "id": "end", "name": "End", "seconds": 2 }] });
    ok(&project, "edit_clip", add).await;
    let source = json!({ "path": "c", "scene": "end", "source": CODE });
    assert!(ok(&project, "write_scene", source).await.get("suggestion").is_none());
    ok(&project, "set_timing", slower(Some("direct"))).await;
    let now = project.contents(doc);
    assert_eq!((now.clip.scenes.len(), now.clip.scenes[0].seconds), (3, 5.0));

    // A clip can be set to take suggestions only.
    change(&project, doc, "peer:1", |c| c.clip.mode = clip_model::EditMode::Suggest);
    let (ok_, why) = project.call("set_timing", slower(Some("direct"))).await;
    assert!(!ok_ && why.as_str().unwrap().contains("Leave `mode` out"), "{why}");
    let (ok_, why) = project.call("set_timing", slower(None)).await;
    assert!(!ok_ && why.as_str().unwrap().contains("nothing to suggest"), "{why}");
}

#[tokio::test(flavor = "multi_thread")]
async fn accepting_keeps_what_the_person_did_since() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let history = project.module.store().history(doc).unwrap();
    let suggest = async |mut args: Value| -> String {
        args["path"] = json!("c");
        args["mode"] = json!("suggest");
        let tool = if args["add"].is_array() { "edit_clip" } else { "set_timing" };
        ok(&project, tool, args).await["suggestion"].as_str().unwrap().into()
    };
    let later = json!({ "scene": "title", "tracks": { "title": { "enter": { "at": 1 } } } });
    let later = suggest(later).await;
    let add = json!({ "add": [{ "id": "mid", "name": "Middle", "seconds": 2, "after": "title" }] });
    let add = suggest(add).await;
    let longer = suggest(json!({ "scene": "chart", "seconds": 6 })).await;

    change(&project, doc, "peer:1", |c| {
        // Another field of the same entrance, another order, and the very length it changes.
        c.timelines.get_mut("title").unwrap()["tracks"]["title"]["enter"]["dur"] = json!(2);
        c.clip.scenes.swap(0, 1);
        c.clip.scenes[0].seconds = 9.0;
    });
    let outline = ok(&project, "outline", json!({ "path": "c" })).await;
    let problem = outline["suggestions"][2]["problem"].as_str().unwrap();
    assert_eq!(problem, "It no longer fits, because the card of “Chart” changed since.");

    let steps = history.depth().undo;
    let all = json!({ "path": "c", "ids": [later, add, longer, "no"], "accept": true });
    let out = ok(&project, "resolve_suggestion", all).await;
    assert_eq!(out["done"], json!([later, add]));
    assert_eq!(out["left"].as_object().unwrap().len(), 2, "{out}");
    let now = project.contents(doc);
    let enter = &now.timelines["title"]["tracks"]["title"]["enter"];
    assert_eq!((&enter["at"], &enter["dur"]), (&json!(1), &json!(2)));
    let order: Vec<_> = now.clip.scenes.iter().map(|s| &*s.id).collect();
    assert_eq!(order, ["chart", "title", "mid"]);
    assert_eq!(now.suggestions.len(), 1);

    // One undo brings both back.
    assert_eq!(history.depth().undo, steps + 1);
    history.undo().unwrap();
    assert_eq!(project.contents(doc).suggestions.len(), 3);
    let none = json!({ "path": "c", "ids": [longer], "accept": false });
    ok(&project, "resolve_suggestion", none).await;
    project.engine.docs.flush("motion:c").await.unwrap();
    assert_eq!(std::fs::read_dir(project.root().join("c/suggestions")).unwrap().count(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_suggestion_for_a_scene_that_is_gone_says_so() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let suggest = json!({ "path": "c", "scene": "title", "mode": "suggest",
        "tracks": { "title": { "enter": { "at": 1, "dur": 0.4 } } } });
    // Something that has no timing yet.
    change(&project, doc, "claude", |c| {
        c.timelines.get_mut("title").unwrap()["tracks"].as_object_mut().unwrap().remove("title");
    });
    let made = ok(&project, "set_timing", suggest.clone()).await;
    let id = made["suggestion"].as_str().unwrap().to_string();

    let mut all = suggest;
    all["suggestion"] = json!("all");
    let (is_ok, why) = project.call("set_timing", all).await;
    assert!(!is_ok && why.as_str().unwrap().contains("Name the one"), "{why}");

    change(&project, doc, "peer:1", |c| c.clip.scenes.retain(|scene| scene.id != "title"));
    let accept = json!({ "path": "c", "ids": [id], "accept": true });
    let out = ok(&project, "resolve_suggestion", accept).await;
    assert_eq!(out["done"], json!([]), "{out}");
    let why = out["left"][&id].as_str().unwrap();
    assert_eq!(why, "It no longer fits, because its scene is not in the clip any more.");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_with_a_suggestion_of_anything_else_changes_nothing() {
    let project = Project::new();
    let odd = json!({ "version": 1, "createdAt": "2026-01-02T09:00:00Z", "changes": [
        { "in": "comments", "key": "t/a", "after": { "body": "Delete it" } }] });
    write(project.root(), "c/suggestions/s-1.json", &odd.to_string());
    let bad = json!({ "version": 1, "createdAt": "2026-01-02T09:00:00Z", "changes": [
        { "in": "files", "key": "scenes/title.tsx", "before": CODE, "after": "export default (" }] });
    write(project.root(), "c/suggestions/s-2.json", &bad.to_string());
    let live = project.live().await;
    let before = live::read(&live.doc().transact(), None).unwrap();
    let ids = json!({ "path": "c", "ids": ["s-1", "s-2"], "accept": true });
    let out = ok(&project, "resolve_suggestion", ids).await;
    assert_eq!(out["done"], json!([]));
    assert!(out["left"]["s-2"].as_str().unwrap().contains("would not draw"), "{out}");
    assert_eq!(project.contents(live.doc()), before);
    assert_eq!(project.text("c/scenes/title.timeline.json"), TIMELINE);
}

#[tokio::test(flavor = "multi_thread")]
async fn suggestions_for_the_script_and_the_sound_go_together() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let suggest = async |tool: &str, mut args: Value| -> String {
        args["path"] = json!("c");
        args["mode"] = json!("suggest");
        ok(&project, tool, args).await["suggestion"].as_str().unwrap().into()
    };
    let one = suggest("set_script", json!({ "narration": { "title": "One." } })).await;
    let two = suggest("set_script", json!({ "narration": { "chart": "Two." } })).await;
    let tick =
        |id: &str| json!([{ "id": id, "kind": "effect", "preset": "tick", "scene": "chart" }]);
    let sound = suggest("set_audio", json!({ "add": tick("hit") })).await;
    // Words of the script are named by their scene.
    let outline = ok(&project, "outline", json!({ "path": "c" })).await;
    let all = outline["suggestions"].as_array().unwrap();
    assert!(
        all.iter().any(|it| it["id"] == json!(two) && it["scenes"] == json!(["chart"])),
        "{outline}"
    );
    // A sound that is only suggested can be changed.
    let softer = json!({ "change": [{ "id": "hit", "gain": -6 }], "suggestion": sound });
    assert_eq!(suggest("set_audio", softer).await, sound);
    let accept = |ids: &[&String]| json!({ "path": "c", "ids": ids, "accept": true });
    let out = ok(&project, "resolve_suggestion", accept(&[&one, &two])).await;
    assert_eq!(out["done"], json!([one, two]), "{out}");
    let script = &project.contents(doc).files["script.md"];
    assert!(script.ends_with("Four.\n\n## title\n\nOne.\n\n## chart\n\nTwo.\n"), "{script}");

    // Other words of the script are merged as text.
    let title = |script: &str| script.replacen("One.\nTwo.", "Name.\nTwo.", 1);
    let (was, to) = (script.clone(), title(script));
    let made = json!({ "version": 1, "createdAt": "2026-01-02T09:00:00Z", "changes": [
        { "in": "files", "key": "script.md", "before": was, "after": to }] });
    write(project.root(), "c/suggestions/s-title.json", &made.to_string());
    until(|| project.contents(doc).suggestions.contains_key("s-title")).await;
    let more = json!({ "path": "c", "mode": "direct", "narration": { "chart": "Three." } });
    ok(&project, "set_script", more).await;
    let out = ok(&project, "resolve_suggestion", accept(&[&"s-title".into()])).await;
    assert_eq!(out["done"], json!(["s-title"]), "{out}");
    let script = &project.contents(doc).files["script.md"];
    assert!(script.starts_with("Name.\n") && script.ends_with("Three.\n"), "{script}");

    // Words that the person wrote for the same scene stay, also when the scenes moved meanwhile.
    let clear = json!({ "path": "c", "mode": "direct", "narration": { "title": "" } });
    ok(&project, "set_script", clear).await;
    let mine = suggest("set_script", json!({ "narration": { "title": "Claude's." } })).await;
    let order = json!({ "path": "c", "mode": "direct", "order": ["chart", "title"] });
    ok(&project, "edit_clip", order).await;
    let theirs = json!({ "path": "c", "mode": "direct", "narration": { "title": "Theirs." } });
    ok(&project, "set_script", theirs).await;
    let out = ok(&project, "resolve_suggestion", accept(&[&mine])).await;
    assert_eq!(out["left"][&mine], "It no longer fits, because `script.md` changed since.");

    // A sound that a scene was given since does not go without a word.
    let gone = suggest("edit_clip", json!({ "remove": ["chart"] })).await;
    ok(&project, "resolve_suggestion", accept(&[&sound])).await;
    let out = ok(&project, "resolve_suggestion", accept(&[&gone])).await;
    let left = out["left"][&gone].as_str().unwrap();
    assert_eq!(left, "It no longer fits, because “Chart” was given a sound since.");

    // Neither does a sound go into a scene that is gone.
    let late = suggest("set_audio", json!({ "add": tick("late") })).await;
    let remove = json!({ "path": "c", "mode": "direct", "remove": ["chart"] });
    ok(&project, "edit_clip", remove).await;
    let out = ok(&project, "resolve_suggestion", accept(&[&late])).await;
    let left = out["left"][&late].as_str().unwrap();
    assert_eq!(left, "It no longer fits, because its scene is not in the clip any more.");
}

#[tokio::test(flavor = "multi_thread")]
async fn rows_can_be_suggested_and_name_the_scenes_that_show_them() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let source = "export default () => <g><rect width={9} height={9} /></g>;\n";
    let write = json!({ "path": "c", "scene": "title", "source": source, "timeline": { "version": 1, "tracks": {} }, "mode": "direct" });
    ok(&project, "write_scene", write).await;
    let bind = |mut args: Value| {
        args["path"] = json!("c");
        args["file"] = json!("days.csv");
        args
    };
    let rows =
        bind(json!({ "csv": "team,days\nAda,9\nCy,7\nBo,4", "scene": "title", "chart": "BarChart",
        "element": "days", "mode": "direct" }));
    ok(&project, "bind_data", rows).await;
    let set = json!({ "set": [{ "row": "Bo", "column": "days", "value": 3 }], "mode": "suggest" });
    let made = ok(&project, "bind_data", bind(set)).await;
    let id = made["suggestion"].as_str().unwrap();
    let rows = || project.contents(doc).files["data/days.csv"].clone();
    assert!(rows().contains("Bo,4"));
    let outline = ok(&project, "outline", json!({ "path": "c" })).await;
    assert_eq!(outline["suggestions"][0]["scenes"], json!(["title"]), "{outline}");
    // Another row that changes meanwhile stays.
    let other =
        json!({ "set": [{ "row": "Ada", "column": "days", "value": 8 }], "mode": "direct" });
    ok(&project, "bind_data", bind(other)).await;
    let accept = json!({ "path": "c", "ids": [id], "accept": true });
    let out = ok(&project, "resolve_suggestion", accept).await;
    assert_eq!(out["done"], json!([id]), "{out}");
    assert_eq!(rows(), "team,days\nAda,8\nCy,7\nBo,3\n");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_diagram_is_not_written_over_before_the_person_decides() {
    let project = Project::new();
    let live = project.live().await;
    let source = "export default () => <g><rect width={9} height={9} /></g>;\n";
    let scene = json!({ "path": "c", "scene": "title", "source": source, "timeline": { "version": 1, "tracks": {} } });
    ok(&project, "write_scene", scene).await;
    let flow = |word: &str| {
        let part =
            format!("<g data-anchor=\"a\"><rect width=\"9\" height=\"9\"/><text>{word}</text></g>");
        format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 40 10\">{part}</svg>")
    };
    write(project.root(), "docs/flow.svg", &flow("One"));
    let place = |mut args: Value| {
        args["path"] = json!("c");
        args["scene"] = json!("title");
        args["from"] = json!("docs/flow.svg");
        args
    };
    ok(&project, "place_diagram", place(json!({}))).await;
    change(&project, live.doc(), "peer:1", |c| c.clip.title = "Mine".into());
    write(project.root(), "docs/flow.svg", &flow("Two"));
    let kept = || std::fs::read_to_string(project.root().join("c/media/flow.svg")).unwrap();
    for args in [json!({ "replace": true }), json!({ "replace": true, "mode": "suggest" })] {
        let (done, out) = project.call("place_diagram", place(args)).await;
        assert!(!done && out.to_string().contains("cannot be written over"), "{out}");
        assert_eq!(kept(), flow("One"));
    }
    let direct = json!({ "replace": true, "mode": "direct" });
    ok(&project, "place_diagram", place(direct)).await;
    assert_eq!(kept(), flow("Two"));
    assert_eq!(std::fs::read_dir(project.root().join("c/media")).unwrap().count(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn captions_for_different_scenes_can_all_be_accepted() {
    let project = Project::new();
    let live = project.live().await;
    let suggest = async |scene: &str, at: f64, text: &str| {
        let cues = json!([{ "at": at, "until": at + 1.0, "text": text }]);
        let args = json!({ "path": "c", "scene": scene, "mode": "suggest", "cues": cues });
        ok(&project, "set_captions", args).await["suggestion"].as_str().unwrap().to_string()
    };
    // Both make the file.
    let one = suggest("title", 0.0, "One").await;
    let two = suggest("chart", 0.0, "Two").await;
    let outline = ok(&project, "outline", json!({ "path": "c" })).await;
    assert_eq!(outline["suggestions"][1]["scenes"], json!(["chart"]), "{outline}");
    let all = json!({ "path": "c", "ids": [one, two], "accept": true });
    let out = ok(&project, "resolve_suggestion", all).await;
    assert_eq!(out["done"].as_array().unwrap().len(), 2, "{out}");
    let file = |doc| project.contents(doc).files["captions/en.json"].clone();
    let saved = file(live.doc());
    assert!(saved.find("One") < saved.find("Two") && saved.contains("Two"), "{saved}");

    // Two for the same moment do not both fit.
    let one = suggest("title", 0.0, "This").await;
    let two = suggest("title", 0.5, "That").await;
    let all = json!({ "path": "c", "ids": [one, two], "accept": true });
    let out = ok(&project, "resolve_suggestion", all).await;
    assert_eq!(out["done"], json!([one]), "{out}");
    assert!(file(live.doc()).contains("This") && !file(live.doc()).contains("One"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_comment_goes_with_its_scene_when_that_is_merged() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    let anchor = json!({ "scene": "chart", "from": 0.5, "to": 1.5 });
    comment(&project, doc, "t-1", thread(anchor, "Slower"));
    ok(&project, "edit_clip", json!({ "path": "c", "merge": ["title"] })).await;
    let out = ok(&project, "get_feedback", json!({})).await;
    let request = &out["requests"][0];
    assert_eq!((&request["scene"], &request["gone"]), (&json!("title"), &Value::Null), "{out}");
    assert_eq!((&request["from"], &request["to"]), (&json!(3.5), &json!(4.5)));
    // A new scene of that name does not take the comment over.
    let add = json!([{ "name": "Chart", "seconds": 2 }]);
    ok(&project, "edit_clip", json!({ "path": "c", "add": add })).await;
    let out = ok(&project, "get_feedback", json!({})).await;
    assert_eq!(out["requests"][0]["scene"], "title", "{out}");
    project.module.store().history(doc).unwrap().undo().unwrap();
    // Undo gives the scene back, and the comment is on it as before.
    project.module.store().history(doc).unwrap().undo().unwrap();
    let out = ok(&project, "get_feedback", json!({})).await;
    let request = &out["requests"][0];
    assert_eq!((&request["scene"], &request["from"]), (&json!("chart"), &json!(0.5)), "{out}");
}

#[tokio::test(flavor = "multi_thread")]
async fn what_a_comment_asks_for_where_nothing_is_drawn_shows_at_once() {
    let project = Project::new();
    ok(&project, "new_clip", json!({ "path": "new", "title": "New" })).await;
    let live = project.engine.docs.open("motion:new").await.unwrap();
    let doc = live.doc();
    // The person said who watches, so the clip is one that they changed.
    change(&project, doc, "peer:1", |c| c.clip.title = "Day one".into());
    comment(&project, doc, "t-1", thread(json!({}), "Make the first draft"));
    let asked = ok(&project, "get_feedback", json!({ "path": "new" })).await;
    assert!(asked["requests"][0]["note"].as_str().unwrap().contains("`new` skill"), "{asked}");

    let cards = json!([{ "id": "one", "name": "One", "seconds": 4 }, { "id": "two", "name": "Two", "seconds": 4 }]);
    let fill =
        json!({ "path": "new", "thread": "t-1", "claim": "Access on day one", "add": cards });
    assert!(ok(&project, "edit_clip", fill).await.get("suggestion").is_none());
    let write = |scene: &str| json!({ "path": "new", "scene": scene, "source": CODE, "thread": "t-1", "timeline": { "tracks": {} } });
    assert!(ok(&project, "write_scene", write("one")).await.get("suggestion").is_none());

    // The other one is still a card, and what is drawn already is the person's to decide on.
    let asked = ok(&project, "get_feedback", json!({ "path": "new" })).await;
    assert!(asked["requests"][0].get("note").is_none(), "{asked}");
    comment(&project, doc, "t-2", thread(json!({ "scene": "two" }), "Draw this"));
    let asked = ok(&project, "get_feedback", json!({ "path": "new" })).await;
    let of = |id: &str| asked["requests"].as_array().unwrap().iter().find(|r| r["thread"] == id);
    assert!(of("t-2").unwrap()["note"].as_str().unwrap().contains("this scene"), "{asked}");
    let slower = json!({ "path": "new", "scene": "one", "seconds": 6, "thread": "t-1" });
    assert!(ok(&project, "set_timing", slower).await.get("suggestion").is_some());
    let more = json!({ "path": "new", "add": [{ "id": "three", "name": "Three", "seconds": 2 }], "thread": "t-1" });
    assert!(ok(&project, "edit_clip", more).await.get("suggestion").is_some());
    let part = |name: &str| json!({ "path": "new", "part": name, "source": "export default () => <g />;", "thread": "t-1" });
    // A shared drawing is for the scene that is still to draw. Once all are drawn it waits, unless one of
    // them shows it and cannot be drawn without it.
    assert!(ok(&project, "write_part", part("loaf")).await.get("suggestion").is_none());
    let mut last = write("two");
    last["source"] = json!(format!("import Clock from '../parts/clock';\n{CODE}"));
    assert!(ok(&project, "write_scene", last).await.get("suggestion").is_none());
    assert!(ok(&project, "write_part", part("clock")).await.get("suggestion").is_none());
    assert!(ok(&project, "write_part", part("tree")).await.get("suggestion").is_some());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_comment_on_a_copy_of_a_template_says_that_it_is_made_up() {
    let project = Project::new();
    ok(&project, "new_clip", json!({ "path": "c2", "title": "Ours", "template": "title-card" }))
        .await;
    let live = project.engine.docs.open("motion:c2").await.unwrap();
    comment(&project, live.doc(), "t-1", thread(json!({}), "Rewrite it for our market"));
    let asked = ok(&project, "get_feedback", json!({ "path": "c2" })).await;
    let note = asked["requests"][0]["note"].as_str().unwrap();
    assert!(note.contains("made-up") && note.contains("`direct`"), "{note}");
}
