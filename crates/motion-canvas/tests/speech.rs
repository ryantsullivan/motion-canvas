//! Captions from recordings, and the AI voice. The models are too large for a test, so what one would
//! have heard is put where the engine keeps it.

mod support;

use motion_canvas::live::Contents;
use motion_canvas::speech;
use serde_json::{Value, json};
use support::{Project, change, tone, write};

const MODEL: &str = "whisper-base";

/// A clip in which somebody speaks from the second scene's first half second on, and what they say.
async fn spoken() -> Project {
    let project = Project::new();
    let folder = project.root().join("c");
    write(project.root(), "c/media/voice.wav", "");
    std::fs::write(folder.join("media/voice.wav"), tone(6.0, 0.0)).unwrap();
    let heard = json!({ "language": "en", "said": [
        { "at": 0.2, "until": 0.9, "text": "Before the cut." },
        { "at": 1.2, "until": 2.5, "text": "It took fifteen days." },
        { "at": 2.5, "until": 4.0, "text": "Now it takes two." },
        { "at": 5.0, "until": 5.8, "text": "After the cut." },
    ] });
    let kept = speech::kept(&folder, MODEL, None, "media/voice.wav");
    std::fs::create_dir_all(kept.parent().unwrap()).unwrap();
    std::fs::write(kept, heard.to_string()).unwrap();
    let voice = json!({ "id": "voice", "kind": "narration", "src": "media/voice.wav", "scene": "chart",
        "at": 0.5, "in": 1, "out": 4.5 });
    let (ok, said) = project.call("set_audio", json!({ "path": "c", "add": [voice] })).await;
    assert!(ok, "{said}");
    project
}

fn captions(contents: &Contents, language: &str) -> Vec<Value> {
    let file: Value =
        serde_json::from_str(&contents.files[&format!("captions/{language}.json")]).unwrap();
    file["cues"].as_array().unwrap().clone()
}

#[tokio::test(flavor = "multi_thread")]
async fn captions_follow_the_recording() {
    let project = spoken().await;
    let old = json!([
        { "scene": "title", "at": 0, "until": 2, "text": "Stays, in another scene." },
        { "scene": "chart", "at": 0, "until": 0.4, "text": "Stays, before the voice." },
        { "scene": "chart", "at": 1, "until": 2, "text": "Goes." },
    ]);
    let set = json!({ "path": "c", "language": "en-GB", "cues": old });
    assert!(project.call("set_captions", set).await.0);
    let live = project.live().await;
    let undo = project.module.store().history(live.doc()).unwrap().depth().undo;

    let (ok, said) = project.call("caption_recordings", json!({ "path": "c" })).await;
    assert!(ok, "{said}");
    assert_eq!((&said["language"], &said["new"]), (&json!("en-GB"), &json!(2)));
    let all = captions(&project.contents(live.doc()), "en-GB");
    let texts: Vec<_> = all.iter().map(|it| it["text"].as_str().unwrap()).collect();
    let now = [
        "Stays, in another scene.",
        "Stays, before the voice.",
        "It took fifteen days.",
        "Now it takes two.",
    ];
    assert_eq!(texts, now);
    // A second into the file is half a second into the scene.
    let new = json!({ "scene": "chart", "at": 0.7, "until": 2, "text": now[2], "check": true });
    assert_eq!(all[2], new);
    assert_eq!(project.module.store().history(live.doc()).unwrap().depth().undo, undo + 1);

    let other = json!({ "path": "c", "scene": "title" });
    let (ok, said) = project.call("caption_recordings", other).await;
    assert!(!ok && said.as_str().unwrap().contains("no recording there"), "{said}");
    let odd = json!({ "path": "c", "language": "xx" });
    let (ok, said) = project.call("caption_recordings", odd).await;
    assert!(!ok && said.as_str().unwrap().contains("do not know the language `xx`"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_page_gets_captions_for_where_the_recording_is_by_then() {
    let project = spoken().await;
    let ask = "POST /api/motion/speech/listen";
    let (status, started) = project.ask_json(ask, r#"{ "path": "c" }"#).await;
    assert_eq!(status, 200, "{started}");
    let live = project.live().await;
    change(&project, live.doc(), "a-page", |to| {
        to.clip.audio[0].extra.insert("at".into(), json!(1));
    });
    let task = format!("GET /api/motion/speech/task?id={}", started["id"]);
    let result = loop {
        let (_, state) = project.ask_json(&task, "").await;
        assert_eq!(state.get("problem"), None, "{state}");
        if let Some(result) = state.get("result") {
            break result.clone();
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    };
    assert_eq!((&result["language"], &result["new"]), (&json!("en"), &json!(2)));
    assert_eq!(result["cues"][0]["at"], 1.2);
    assert!(!project.contents(live.doc()).files.contains_key("captions/en.json"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_recording_that_is_still_on_its_way_is_waited_for() {
    let project = spoken().await;
    let live = project.live().await;
    let cue = project.contents(live.doc()).clip.audio.remove(0);
    change(&project, live.doc(), "a-page", |to| to.clip.audio.clear());
    let late = async {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        change(&project, live.doc(), "a-page", |to| to.clip.audio.push(cue));
    };
    let body = r#"{ "path": "c", "scene": "chart", "src": "media/voice.wav" }"#;
    let ((status, started), ()) =
        tokio::join!(project.ask_json("POST /api/motion/speech/listen", body), late);
    assert!(status == 200 && started["id"].is_number(), "{started}");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_file_of_an_ai_voice_stays_one() {
    let project = Project::new();
    let plain = tone(1.0, 0.0);
    let mark = b"LIST\x20\0\0\0INFOICMT\x14\0\0\0AI-generated voice\0\0";
    let mut marked = [&plain[..36], mark, &plain[36..]].concat();
    let long = marked.len() as u32 - 8;
    marked[4..8].copy_from_slice(&long.to_le_bytes());
    let take = "POST /api/motion/take?path=c&name=again.wav";
    let (_, taken) = project.ask(take, "application/octet-stream", &marked).await;
    let taken: Value = serde_json::from_slice(&taken).unwrap();
    assert_eq!(taken["generated"], true, "{taken}");
    write(project.root(), "c/media/voice.wav", "");
    std::fs::write(project.root().join("c/media/voice.wav"), marked).unwrap();
    std::fs::write(project.root().join("c/media/mine.wav"), plain).unwrap();
    let add = |id: &str, file: &str| json!({ "id": id, "kind": "narration", "src": file, "scene": "title" });
    let add =
        json!({ "path": "c", "add": [add("a", "media/voice.wav"), add("b", "media/mine.wav")] });
    let (ok, said) = project.call("set_audio", add).await;
    assert!(ok, "{said}");
    let marks = async || {
        let live = project.live().await;
        let audio = project.contents(live.doc()).clip.audio;
        audio.iter().map(|cue| cue.extra.contains_key("generated")).collect::<Vec<_>>()
    };
    assert_eq!(marks().await, [true, false]);
    let live = project.live().await;
    assert_eq!(speech::voiced(&project.contents(live.doc())), ["title"]);
    let swap =
        json!([{ "id": "a", "src": "media/mine.wav" }, { "id": "b", "src": "media/voice.wav" }]);
    assert!(project.call("set_audio", json!({ "path": "c", "change": swap })).await.0);
    assert_eq!(marks().await, [false, true]);
    // Nothing of the old file's length is left, and an AI voice always has its own.
    let ends = async || {
        let live = project.live().await;
        let audio = project.contents(live.doc()).clip.audio;
        audio.iter().map(|cue| cue.extra.get("out").cloned()).collect::<Vec<_>>()
    };
    let had = ends().await;
    assert!(had[0].is_none() && had[1].is_some(), "{had:?}");
    let longer = json!([{ "id": "b", "out": null }]);
    assert!(project.call("set_audio", json!({ "path": "c", "change": longer })).await.0);
    assert_eq!(ends().await, had);
}

#[tokio::test(flavor = "multi_thread")]
async fn no_model_comes_without_a_yes() {
    let project = spoken().await;
    // Another state of the file is another recording.
    std::fs::write(project.root().join("c/media/voice.wav"), tone(5.0, 0.0)).unwrap();
    let (ok, said) = project.call("caption_recordings", json!({ "path": "c" })).await;
    let said = said.as_str().unwrap();
    assert!(!ok && said.contains("77 MB") && said.contains("Ask the person"), "{said}");
    let (_, needs) = project.ask_json("POST /api/motion/speech/listen", r#"{ "path": "c" }"#).await;
    assert_eq!(needs, json!({ "needs": MODEL }));

    let (_, state) = project.ask_json("GET /api/motion/speech?path=c", "").await;
    let models = state["models"].as_array().unwrap();
    assert!(models.iter().all(|model| model["here"] == false), "{state}");
    assert_eq!((&state["chosen"], &state["voice"]["on"]), (&json!(MODEL), &json!(false)));
    let model = "PUT /api/motion/speech/model";
    let (status, said) = project.ask(model, "application/octet-stream", b"a model").await;
    let said = String::from_utf8(said).unwrap();
    assert!(status == 422 && said.contains("not one of the files"), "{said}");
    assert!(!project.root().join(".models").exists(), "nothing was fetched or kept");
}

#[tokio::test(flavor = "multi_thread")]
async fn only_a_kit_turns_the_ai_voice_on() {
    let project = Project::new();
    let speak = || project.call("speak_script", json!({ "path": "c" }));
    let (ok, said) = speak().await;
    assert!(!ok && said.as_str().unwrap().contains("Only a kit turns it on"), "{said}");

    let kit = r#"{"canvasKit":1,"id":"acme","label":"Acme","version":"1.0.0","tokens":{},"canvases":{"motion":"canvases/motion"}}"#;
    write(project.root(), "kits/acme/kit/kit.json", kit);
    let rules = "kits/acme/kit/canvases/motion/motion.json";
    write(project.root(), rules, r#"{"voice":{"ai":false}}"#);
    let named = json!({ "path": "c", "kit": "acme" });
    let (ok, said) = project.call("edit_clip", named).await;
    assert!(ok, "{said}");
    assert!(speak().await.1.as_str().unwrap().contains("Only a kit"));
    write(project.root(), rules, r#"{"voice":{"ai":true,"speaker":"nobody"}}"#);
    assert!(speak().await.1.as_str().unwrap().contains("not `heart` or `michael`"));

    write(project.root(), rules, r#"{"voice":{"ai":true,"speaker":"michael"}}"#);
    let (_, state) = project.ask_json("GET /api/motion/speech?path=c", "").await;
    assert_eq!(state["voice"], json!({ "on": true }));
    assert!(speak().await.1.as_str().unwrap().contains("Nothing is written to say"));
    let words = json!({ "path": "c", "narration": { "title": "Fifteen days." } });
    assert!(project.call("set_script", words).await.0);
    let (ok, said) = speak().await;
    assert!(!ok && said.as_str().unwrap().contains("Kokoro"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_ai_voice_shows_in_the_picture() {
    let project = Project::drawing_with(Some(support::program()));
    let code = "export default () => <rect width={1920} height={1080} fill=\"#123456\" />;";
    write(project.root(), "c/scenes/title.tsx", code);
    write(project.root(), "c/media/voice.wav", "");
    std::fs::write(project.root().join("c/media/voice.wav"), tone(1.0, 0.0)).unwrap();
    let card = "GET /api/motion/card?path=c&scene=title&at=2.5";
    let (_, before) = project.ask(card, "text/plain", b"").await;
    let voice =
        json!({ "id": "voice", "kind": "narration", "src": "media/voice.wav", "scene": "title" });
    let (ok, said) = project.call("set_audio", json!({ "path": "c", "add": [voice] })).await;
    assert!(ok, "{said}");
    assert_eq!(project.ask(card, "text/plain", b"").await.1, before, "a person speaks");
    let live = project.live().await;
    change(&project, live.doc(), "a-page", |to| {
        to.clip.audio[0].extra.insert("generated".into(), json!(true));
    });
    let (status, labelled) = project.ask(card, "text/plain", b"").await;
    assert!(status == 200 && labelled != before);
    let hide = json!({ "path": "c", "change": [{ "id": "voice", "generated": null }] });
    let (ok, said) = project.call("set_audio", hide).await;
    assert!(!ok && said.as_str().unwrap().contains("generated"), "{said}");
    let (_, outline) = project.call("outline", json!({ "path": "c" })).await;
    assert!(outline.to_string().contains("kit does not turn it on"), "{outline}");
}
