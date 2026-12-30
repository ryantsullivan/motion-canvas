//! Published versions of a clip, and how the other canvases get them.

mod support;

use canvas_engine::embed::EmbedRequest;
use canvas_engine::yrs::{Map, ReadTxn, Transact};
use canvas_engine::{EmbedView, Module};
use serde_json::{Value, json};
use support::{Project, change, until, write};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// A clip of half a second that can be drawn.
async fn short() -> Project {
    let project = Project::drawing_with(Some(support::program()));
    for (scene, words) in [("title", "One"), ("chart", "Two")] {
        let source = format!(
            "export default () => <text data-dc-id=\"t\" x={{99}} y={{500}} fontSize={{200}}>{words}</text>;"
        );
        let args = json!({ "path": "c", "scene": scene, "source": source });
        assert!(project.call("write_scene", args).await.0);
    }
    let seconds = json!({ "path": "c", "change": [
        { "id": "title", "seconds": 0.2 },
        { "id": "chart", "seconds": 0.3, "words": "It got worse" }
    ] });
    assert!(project.call("edit_clip", seconds).await.0);
    let said = json!({ "path": "c", "narration": { "title": "Fifteen days." } });
    assert!(project.call("set_script", said).await.0);
    project
}

async fn embedded(project: &Project, view: Option<&str>) -> EmbedView {
    let request =
        json!({ "kind": "motion", "src": "c", "view": view, "width": 960, "height": 540 });
    let request: EmbedRequest = serde_json::from_value(request).unwrap();
    project.module.embed(&project.engine, &request).await.unwrap()
}

/// The names of the versions that a page hears of.
fn shown(doc: &canvas_engine::yrs::Doc) -> Vec<String> {
    let txn = doc.transact();
    let map = txn.get_map("published").unwrap();
    let mut names: Vec<_> = map.keys(&txn).map(ToString::to_string).collect();
    names.sort();
    names
}

/// One request to a server, with its status, headers and body.
async fn get(port: u16, uri: &str, more: &str) -> (u16, String, Vec<u8>) {
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let ask =
        format!("GET {uri} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{more}Connection: close\r\n\r\n");
    stream.write_all(ask.as_bytes()).await.unwrap();
    let mut answer = Vec::new();
    stream.read_to_end(&mut answer).await.unwrap();
    let end = answer.windows(4).position(|four| four == b"\r\n\r\n").unwrap();
    let head = String::from_utf8(answer[..end].to_vec()).unwrap().to_lowercase();
    (head[9..12].parse().unwrap(), head, answer[end + 4..].to_vec())
}

#[tokio::test(flavor = "multi_thread")]
async fn publishes_versions_that_others_pin() {
    let project = short().await;
    let live = project.live().await;
    let folder = project.root().join("c/published");

    // Before the first one, the place in a doc says what to do, and hears of it when it is there.
    let none = embedded(&project, None).await;
    assert!(none.problem.as_deref().unwrap().contains("not published yet"), "{none:?}");
    assert_eq!(none.live, ["motion:c"]);

    let (ok, said) = project.call("publish", json!({ "path": "c" })).await;
    if canvas_motion::Ffmpeg::find().is_none() {
        assert!(!ok && said.as_str().unwrap().contains("no ffmpeg"), "{said}");
        assert!(std::fs::read_dir(&folder).is_ok_and(|mut all| all.next().is_none()));
        return;
    }
    assert!(ok, "{said}");
    assert_eq!(
        (&said["version"], &said["unchanged"], &said["folder"], &said["embed"]),
        (
            &json!(1),
            &json!(false),
            &json!("c/published/v1"),
            &json!({ "kind": "motion", "src": "c", "view": "v1" })
        )
    );
    let mut files: Vec<_> = std::fs::read_dir(folder.join("v1"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    files.sort();
    assert_eq!(files, ["clip.mp4", "clip.v1.json", "clip.webm", "poster.png", "transcript.txt"]);
    let manifest: Value =
        serde_json::from_str(&project.text("c/published/v1/clip.v1.json")).unwrap();
    assert_eq!(manifest["scenes"][1], json!({ "id": "chart", "name": "Chart", "at": 0.2 }));
    assert_eq!((&manifest["seconds"], &manifest["width"]), (&json!(0.5), &json!(1920)));
    assert_eq!(
        project.text("c/published/v1/transcript.txt"),
        "Onboarding\n\nFifteen days.\n\nIt got worse\n"
    );
    assert_eq!(shown(live.doc()), ["v1"]);

    // Without a change there is nothing to publish.
    let (_, again) = project.call("publish", json!({ "path": "c" })).await;
    assert_eq!((&again["version"], &again["unchanged"]), (&json!(1), &json!(true)));

    let words = json!({ "path": "c", "scene": "title", "element": "t", "text": "Three" });
    assert!(project.call("set_text", words).await.0);
    let tick =
        json!({ "id": "hit", "kind": "effect", "scene": "chart", "at": 0, "preset": "tick" });
    change(&project, live.doc(), "claude", |c| {
        c.clip.audio.push(serde_json::from_value(tick).unwrap());
    });
    let first = std::fs::read(folder.join("v1/clip.mp4")).unwrap();
    let (ok, second) = project.call("publish", json!({ "path": "c" })).await;
    assert!(ok && second["version"] == 2, "{second}");
    assert_eq!(std::fs::read(folder.join("v1/clip.mp4")).unwrap(), first);
    assert_eq!(shown(live.doc()), ["v1", "v2"]);
    // Neither a publish nor what it brings to the page is a step to undo.
    let history = project.module.store().history(live.doc()).unwrap();
    assert_eq!((&manifest["sound"], &second["sound"]), (&json!(false), &json!(true)));
    let undo = history.depth().undo;
    assert!(history.undo().is_some() && history.depth().undo == undo - 1);
    assert_eq!(shown(live.doc()), ["v1", "v2"]);

    let old = embedded(&project, Some("v1")).await;
    let video = old.video.unwrap();
    assert_eq!((old.title.as_str(), video.view.as_str()), ("Onboarding", "v1"));
    assert_eq!(video.newer.unwrap().view, "v2");
    assert!(
        old.svg.contains("data:image/png;base64,") && video.transcript.unwrap().contains("Fif")
    );
    let newest = embedded(&project, None).await.video.unwrap();
    assert_eq!((newest.view.as_str(), newest.newer), ("v2", None));
    let views = project.module.embed_views(&project.engine, "c").await.unwrap();
    assert!(views[0].view == "v2" && views[1].title.starts_with("Version 1, 20"), "{views:?}");
    let gone = embedded(&project, Some("v9")).await;
    assert!(gone.video.is_none() && gone.problem.unwrap().contains("v9"));

    // One that somebody deletes goes from every page, and its number is not used again.
    std::fs::remove_dir_all(folder.join("v1")).unwrap();
    until(|| shown(live.doc()) == ["v2"]).await;
    // One that comes with a pull is noticed too.
    std::fs::create_dir(folder.join("coming")).unwrap();
    for entry in std::fs::read_dir(folder.join("v2")).unwrap() {
        let from = entry.unwrap().path();
        std::fs::copy(&from, folder.join("coming").join(from.file_name().unwrap())).unwrap();
    }
    let about = project.text("c/published/v2/clip.v1.json");
    let about = about.replacen("\"version\": 2", "\"version\": 3", 1);
    write(project.root(), "c/published/coming/clip.v1.json", &about);
    std::fs::rename(folder.join("coming"), folder.join("v3")).unwrap();
    until(|| shown(live.doc()) == ["v2", "v3"]).await;
    let scene = &serde_json::from_str::<Value>(&project.text("c/clip.json")).unwrap()["scenes"][0];
    let cue = json!({ "scene": scene["id"], "at": 0, "until": 0.2, "text": "Hello" });
    let words = json!({ "version": 1, "cues": [cue] }).to_string();
    write(project.root(), "c/captions/en.json", &words);
    until(|| {
        let txn = live.doc().transact();
        txn.get_map("files").unwrap().contains_key(&txn, "captions/en.json")
    })
    .await;
    let (_, fourth) = project.call("publish", json!({ "path": "c" })).await;
    assert_eq!((&fourth["version"], &fourth["captions"][0]["file"]), (&json!(4), &json!("en.vtt")));
    assert!(project.text("c/published/v4/en.vtt").contains("00:00:00.000 --> 00:00:00.200"));
}

#[tokio::test(flavor = "multi_thread")]
async fn gives_players_the_files_of_a_version_and_no_others() {
    let project = Project::new();
    let (root, at) = (project.root(), "c/published/v1");
    let file =
        |file: &str, kind: &str, bytes: u32| json!({ "file": file, "type": kind, "bytes": bytes });
    let mut manifest = json!({
        "format": "clip.v1", "version": 1, "title": "Onboarding", "published": "2026-05-04T10:20:30Z",
        "madeFrom": "", "seconds": 1, "fps": 30, "width": 1920, "height": 1080, "sound": false,
        "video": [file("clip.mp4", "video/mp4", 10)], "poster": file("poster.png", "text/html", 1),
        "transcript": file("transcript.txt", "text/plain", 1), "scenes": []
    });
    write(root, &format!("{at}/clip.v1.json"), &manifest.to_string());
    write(root, &format!("{at}/clip.mp4"), "0123456789");
    write(root, &format!("{at}/poster.png"), "<script>");
    write(root, &format!("{at}/transcript.txt"), "x");
    write(root, &format!("{at}/other.txt"), "x");

    let listener = canvas_engine::http::bind(0).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let router = project.module.routes(project.engine.clone());
    tokio::spawn(async move { canvas_engine::axum::serve(listener, router).await });
    let url =
        |version: &str, file: &str| format!("/published/file?path=c&version={version}&file={file}");

    let (status, head, body) = get(port, &url("v1", "clip.mp4"), "").await;
    assert_eq!((status, body.as_slice()), (200, b"0123456789".as_slice()), "{head}");
    assert!(head.contains("accept-ranges: bytes") && head.contains("content-type: video/mp4"));
    let (status, head, body) = get(port, &url("v1", "clip.mp4"), "Range: bytes=3-5\r\n").await;
    assert_eq!((status, body.as_slice()), (206, b"345".as_slice()));
    assert!(head.contains("content-range: bytes 3-5/10"), "{head}");
    let (status, head, _) = get(port, &url("v1", "clip.mp4"), "Range: bytes=10-\r\n").await;
    assert!(status == 416 && head.contains("content-range: bytes */10"), "{head}");
    // What calls itself a page is only bytes.
    let (_, head, _) = get(port, &url("v1", "poster.png"), "").await;
    assert!(head.contains("application/octet-stream") && head.contains("sandbox"), "{head}");
    for (version, file) in [
        ("v1", "other.txt"),
        ("v1", "clip.v1.json"),
        ("v1", "../../clip.json"),
        ("v2", "clip.mp4"),
        ("..", "clip.json"),
    ] {
        assert_eq!(get(port, &url(version, file), "").await.0, 404, "{version} {file}");
    }
    // Nor is a version one whose file is a link to somewhere outside the project.
    #[cfg(unix)]
    {
        let away = tempfile::tempdir().unwrap();
        write(away.path(), "secret.txt", "secret");
        std::fs::remove_file(root.join(at).join("transcript.txt")).unwrap();
        std::os::unix::fs::symlink(
            away.path().join("secret.txt"),
            root.join(at).join("transcript.txt"),
        )
        .unwrap();
        let shown = embedded(&project, None).await;
        assert!(shown.video.is_none() && shown.problem.is_some(), "{shown:?}");
        assert_eq!(get(port, &url("v1", "clip.mp4"), "").await.0, 404);
        std::fs::remove_file(root.join(at).join("transcript.txt")).unwrap();
        write(root, &format!("{at}/transcript.txt"), "x");
        assert_eq!(get(port, &url("v1", "clip.mp4"), "").await.0, 200);
    }
    // A version that names a file outside its folder is not one.
    manifest["poster"]["file"] = json!("../../clip.json");
    write(root, &format!("{at}/clip.v1.json"), &manifest.to_string());
    assert_eq!(get(port, &url("v1", "clip.mp4"), "").await.0, 404);
}
