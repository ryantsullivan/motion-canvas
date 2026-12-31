//! The sounds of a clip: Claude's tool, what a page hears, a recording, and the sound of a video.

mod support;

use std::path::Path;
use std::process::Command;

use serde_json::{Value, json};
use support::{Project, tone, write};

/// The loudest sample of a 16-bit stereo WAV file at 48,000 samples a second, between two times.
fn loudest(wav: &[u8], from: f64, to: f64) -> i16 {
    let at = |seconds: f64| 44 + (seconds * 48000.0) as usize * 4;
    let samples = wav[at(from)..at(to).min(wav.len())].as_chunks::<2>().0;
    samples.iter().map(|two| i16::from_le_bytes(*two).saturating_abs()).max().unwrap()
}

fn saved(project: &Project) -> Value {
    serde_json::from_str(&project.text("c/clip.json")).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn claude_sets_the_sounds_in_one_step() {
    let project = Project::new();
    let call = |args: Value| project.call("set_audio", args);
    let (ok, out) = call(json!({ "path": "c", "add": [
        { "kind": "music", "preset": "warm", "tempo": 90 },
        { "kind": "effect", "preset": "tick", "scene": "title", "element": "title" },
        { "kind": "effect", "preset": "tick", "scene": "chart", "at": 1 },
    ] }))
    .await;
    assert!(ok, "{out}");
    let ids: Vec<_> = out["audio"].as_array().unwrap().iter().map(|cue| &cue["id"]).collect();
    assert_eq!(ids, ["warm", "tick", "tick-2"]);
    assert_eq!(out.get("problems"), None);

    let (ok, out) = call(json!({ "path": "c", "remove": ["tick-2"], "change": [
        { "id": "warm", "muted": true, "tempo": null, "preset": "calm" },
    ] }))
    .await;
    assert!(ok, "{out}");
    let warm = json!({ "id": "warm", "kind": "music", "muted": true, "preset": "calm" });
    assert_eq!(out["audio"][0], warm);
    project.engine.docs.flush("motion:c").await.unwrap();
    assert_eq!(saved(&project)["audio"].as_array().unwrap().len(), 2);
    let live = project.live().await;
    let history = project.module.store().history(live.doc()).unwrap();
    assert_eq!(history.depth().undo, 2);

    for (args, why) in [
        (json!({}), "`add`, `change` or `remove`"),
        (json!({ "remove": ["gone"] }), "no sound `gone`. The clip has `warm`, `tick`"),
        (json!({ "add": [{ "kind": "effect" }] }), "It has no `preset`"),
        (json!({ "add": [{ "kind": "effect", "preset": "bang" }] }), "must be one of"),
        (json!({ "add": [{ "kind": "narration", "src": "media/none.wav" }] }), "There is no file"),
        (json!({ "add": [{ "kind": "narration", "src": "../../x.wav" }] }), "not a path"),
        (json!({ "change": [{ "id": "tick", "element": "nothing" }] }), "no element `nothing`"),
        (json!({ "change": [{ "id": "warm", "muted": null, "tempo": 900 }] }), "from 40 to 220"),
        (json!({ "add": [{ "id": "tick", "kind": "music" }] }), "two audio cues have the id"),
    ] {
        let mut args = args;
        args["path"] = json!("c");
        let (ok, said) = call(args).await;
        assert!(!ok && said.as_str().unwrap().contains(why), "{said}");
    }
    // All that would not play are named at once.
    let late = |id: &str| json!({ "id": id, "kind": "effect", "preset": "tick", "at": 9000 });
    let (ok, said) = call(json!({ "path": "c", "add": [late("one"), late("two")] })).await;
    let said = said.as_str().unwrap();
    assert!(!ok && said.contains("`one` would") && said.contains("`two` would"), "{said}");
    assert_eq!(history.depth().undo, 2, "what is refused changes nothing");

    // A change that leaves a sound without its moment says so, and so does the outline.
    let still = json!({ "path": "c", "scene": "title", "tracks": { "title": null } });
    let (_, said) = project.call("set_timing", still).await;
    assert!(said["problems"][0].as_str().unwrap().contains("`tick` does not play"), "{said}");
    let (_, outline) = project.call("outline", json!({ "path": "c" })).await;
    assert!(outline["problems"].to_string().contains("`tick` does not play"), "{outline}");

    // The sounds of a scene go with it.
    let (ok, _) = project.call("edit_clip", json!({ "path": "c", "remove": ["title"] })).await;
    assert!(ok);
    let left = project.contents(live.doc()).clip.audio;
    assert_eq!(left.iter().map(|cue| &*cue.id).collect::<Vec<_>>(), ["warm"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_page_hears_its_own_clip_and_keeps_a_recording() {
    let project = Project::new();
    let take = "POST /api/motion/take?path=c&name=narration.wav";
    let (status, body) = project.ask(take, "audio/wav", &tone(1.5, 0.5)).await;
    let body: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!((status, &body["src"]), (200, &json!("media/narration-1.wav")));
    assert_eq!(body["recording"]["seconds"], 1.5);
    let peaks = body["recording"]["peaks"].as_array().unwrap();
    assert_eq!((peaks.len(), &peaks[10]), (75, &json!(0)));
    assert!(peaks[50].as_u64().unwrap() > 20);
    // How long the words take is a guess, which nobody needs once they were said.
    let words = json!({ "path": "c", "narration": { "title": "word ".repeat(20) } });
    let (_, out) = project.call("set_script", words).await;
    assert!(out["problems"].to_string().contains("seconds to say"), "{out}");
    let cue = json!({ "kind": "narration", "scene": "title", "src": "media/narration-1.wav" });
    let (ok, out) = project.call("set_audio", json!({ "path": "c", "add": [cue] })).await;
    assert!(ok, "{out}");
    let (_, out) = project.call("outline", json!({ "path": "c" })).await;
    assert!(!out["problems"].to_string().contains("seconds to say"), "{out}");
    let short = json!({ "path": "c", "change": [{ "id": "title", "seconds": 1 }] });
    let (ok, out) = project.call("edit_clip", short).await;
    assert!(ok, "{out}");
    let (_, out) = project.call("check", json!({ "path": "c" })).await;
    assert!(out.to_string().contains("goes on for 0.5 s after its scene `title` ends"), "{out}");
    // Another one never takes its place, and what is no recording leaves nothing behind.
    let (_, body) = project.ask(take, "audio/wav", &tone(0.5, 0.0)).await;
    assert!(String::from_utf8(body).unwrap().contains("media/narration-2.wav"));
    let (status, body) = project.ask(take, "audio/wav", b"nothing").await;
    assert!(status == 422 && String::from_utf8(body).unwrap().contains("cannot be used"));
    let other = "POST /api/motion/take?path=c&name=take.exe";
    assert_eq!(project.ask(other, "audio/wav", &tone(0.5, 0.0)).await.0, 422);
    let gone = "POST /api/motion/take?path=gone&name=take.wav";
    assert_eq!(project.ask(gone, "audio/wav", &tone(0.5, 0.0)).await.0, 422);
    assert_eq!(std::fs::read_dir(project.root().join("c/media")).unwrap().count(), 2);

    let page = |audio: Value| {
        let scenes = json!([
            { "id": "one", "name": "One", "seconds": 2 },
            { "id": "two", "name": "Two", "seconds": 3 },
        ]);
        let timeline =
            json!({ "version": 1, "tracks": { "word": { "enter": { "at": 0.5, "dur": 0.5 } } } });
        let clip = json!({ "version": 1, "title": "T", "scenes": scenes, "audio": audio });
        json!({ "path": "c", "clip": clip, "timelines": { "two": timeline } }).to_string()
    };
    let cues = json!([
        { "id": "voice", "kind": "narration", "src": "media/narration-1.wav", "scene": "two" },
        { "id": "tick", "kind": "effect", "preset": "tick", "scene": "two", "element": "word", "at": 1 },
        { "id": "lost", "kind": "effect", "preset": "tick", "scene": "two", "element": "gone" },
    ]);
    let (status, mixed) = project.ask_json("POST /api/motion/sound", &page(cues.clone())).await;
    assert_eq!(status, 200, "{mixed}");
    // The files have the fields of a timeline in another order, and it is the same sound.
    let ordered = r#"{"version":1,"tracks":{"word":{"enter":{"at":0.5,"dur":0.5}}}}"#;
    let turned = r#"{"tracks":{"word":{"enter":{"dur":0.5,"at":0.5}}},"version":1}"#;
    let body = page(cues);
    assert!(body.contains(ordered), "{body}");
    let (_, again) =
        project.ask_json("POST /api/motion/sound", &body.replace(ordered, turned)).await;
    assert_eq!(again["key"], mixed["key"]);
    assert_eq!(mixed["recordings"]["media/narration-1.wav"]["seconds"], 1.5);
    assert!(mixed["lengths"]["tick"].as_f64().unwrap() > 0.01);
    assert_eq!(mixed["problems"][0]["cue"], "lost");
    let file = format!("GET /api/motion/sound/file?key={}", mixed["key"].as_str().unwrap());
    let (status, wav) = project.ask(&file, "text/plain", b"").await;
    assert_eq!((status, wav.len()), (200, 44 + 5 * 48000 * 4));
    // The scene starts at 2 seconds and the voice in it half a second later. The tick comes at 4.
    assert!(loudest(&wav, 0.0, 2.45) < 10 && loudest(&wav, 2.55, 3.4) > 1000);
    assert!(loudest(&wav, 3.6, 3.95) < 10 && loudest(&wav, 4.0, 4.1) > 100);

    // What kept a file from being read can pass without a change to it.
    let file = project.root().join("c/media/late.wav");
    let voice = json!([{ "id": "late", "kind": "narration", "src": "media/late.wav" }]);
    let sound = tone(0.5, 0.0);
    std::fs::write(&file, vec![0; sound.len()]).unwrap();
    let then = std::fs::metadata(&file).unwrap().modified().unwrap();
    let (_, unread) = project.ask_json("POST /api/motion/sound", &page(voice.clone())).await;
    assert_eq!(unread["problems"][0]["cue"], "late", "{unread}");
    std::fs::write(&file, sound).unwrap();
    std::fs::File::options().write(true).open(&file).unwrap().set_modified(then).unwrap();
    let (_, read) = project.ask_json("POST /api/motion/sound", &page(voice)).await;
    assert_eq!(read["problems"], json!([]));

    let (_, silent) = project.ask_json("POST /api/motion/sound", &page(json!([]))).await;
    assert_eq!(silent["key"], Value::Null);
    let file = "GET /api/motion/sound/file?key=none";
    assert_eq!(project.ask(file, "text/plain", b"").await.0, 404);
}

fn probe(file: &Path) -> Value {
    let out = Command::new("ffprobe")
        .args(["-v", "error", "-show_streams", "-of", "json"])
        .arg(file)
        .output()
        .unwrap();
    serde_json::from_slice(&out.stdout).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_video_has_the_sound_unless_it_is_left_out() {
    if canvas_motion::Ffmpeg::find().is_none() || Command::new("ffprobe").output().is_err() {
        return;
    }
    let project = Project::drawing_with(Some(support::program()));
    let code = "export default () => <text data-dc-id=\"title\" x={99} y={500}>Hello</text>;";
    write(project.root(), "c/scenes/title.tsx", code);
    write(project.root(), "c/scenes/chart.tsx", code);
    write(project.root(), "c/media/voice.wav", "");
    std::fs::write(project.root().join("c/media/voice.wav"), tone(1.0, 0.0)).unwrap();
    let (ok, _) = project
        .call(
            "edit_clip",
            json!({ "path": "c", "change": [
            { "id": "title", "seconds": 1 }, { "id": "chart", "seconds": 1.5 },
        ] }),
        )
        .await;
    assert!(ok);
    let voice = json!({ "kind": "narration", "src": "media/voice.wav", "scene": "chart" });
    let (ok, said) = project.call("set_audio", json!({ "path": "c", "add": [voice] })).await;
    assert!(ok, "{said}");
    let export = |args: Value| {
        let mut args = args;
        (args["path"], args["height"]) = (json!("c"), json!(720));
        project.call("export", args)
    };
    let sound = |film: &Value| -> Option<f64> {
        let found = probe(&project.root().join(film["file"].as_str().unwrap()));
        let streams = found["streams"].as_array().unwrap().clone();
        let sound = streams.into_iter().find(|stream| stream["codec_type"] == "audio")?;
        sound["duration"].as_str().unwrap().parse().ok()
    };
    let (ok, whole) = export(json!({})).await;
    assert!(ok, "{whole}");
    assert!(!whole["notes"].to_string().contains("sound"), "{whole}");
    assert!((sound(&whole).unwrap() - 2.5).abs() < 0.03, "{:?}", sound(&whole));
    let (_, scene) = export(json!({ "scene": "chart" })).await;
    assert!((sound(&scene).unwrap() - 1.5).abs() < 0.03);
    let (_, silent) = export(json!({ "silent": true })).await;
    assert_eq!(sound(&silent), None);
    // The scene keeps its voice when it is left out of the clip, where it has none.
    let hide = json!({ "path": "c", "change": [{ "id": "chart", "hidden": true }] });
    assert!(project.call("edit_clip", hide).await.0);
    assert!(sound(&export(json!({ "scene": "chart" })).await.1).is_some());
    assert_eq!(sound(&export(json!({})).await.1), None);
}
