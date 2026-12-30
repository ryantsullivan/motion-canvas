//! A real engine with the motion module, on a project in a temporary folder.
#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use canvas_engine::kits::KitSearch;
use canvas_engine::yrs::Doc;
use canvas_engine::{Engine, EngineConfig, Fonts, LiveDoc};
use motion_canvas::MotionModule;
use motion_canvas::kit::Kits;
use motion_canvas::live::{self, Contents};
use serde_json::{Value, json};

pub struct Project {
    pub dir: tempfile::TempDir,
    pub module: MotionModule,
    pub engine: Arc<Engine>,
}

pub fn starter() -> PathBuf {
    Path::new(&std::env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("../../starter-kit/kit")
}

/// A clip with two scenes, one of them built, at `c`.
pub const CLIP: &str = r#"{
  "version": 1,
  "title": "Onboarding",
  "scenes": [
    { "id": "title", "name": "Title", "seconds": 3 },
    { "id": "chart", "name": "Chart", "seconds": 4.5 }
  ],
  "theirs": { "b": 1, "a": 2 }
}
"#;
pub const CODE: &str =
    "export default function Title() {\n  return <h1 data-dc-id=\"title\">Fifteen days</h1>;\n}\n";
pub const TIMELINE: &str = r#"{
  "version": 1,
  "tracks": {
    "title": { "enter": { "at": 0.2, "dur": 0.60 } },
    "bar": { "x": [[2.0, 0], [2.5, 120, "out"]] }
  }
}
"#;

pub fn write(root: &Path, file: &str, text: &str) {
    let file = root.join(file);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, text).unwrap();
}

pub fn write_clip(root: &Path) {
    write(root, "c/clip.json", CLIP);
    write(root, "c/scenes/title.tsx", CODE);
    write(root, "c/scenes/title.timeline.json", TIMELINE);
    write(root, "c/script.md", "One.\nTwo.\nThree.\nFour.\n");
}

impl Project {
    pub fn new() -> Self {
        Self::drawing_with(Some(program()))
    }

    /// One whose frames are drawn by `program`, since a test binary cannot start itself to do it.
    pub fn drawing_with(program: Option<PathBuf>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        write_clip(&root);
        let mut config = EngineConfig::from_env("motion-canvas-test", "0.0.0", "test", 0);
        config.state_dir = root.join(".motion-canvas");
        config.root = root.clone();
        config.web_dir = None;
        let search = KitSearch { root: Some(root.clone()), ..Default::default() };
        let models = root.join(".models");
        let search = KitSearch { local: Some(root.join("kits/acme")), ..search };
        let kits = Kits { starter: Some(starter()), search };
        let mut module = MotionModule::new(root, kits).models_in(models);
        if let Some(program) = program {
            module = module.draw_with(program);
        }
        let engine = Engine::new(config, vec![Arc::new(module.clone())], Fonts::new()).unwrap();
        Self { dir, module, engine }
    }

    pub fn root(&self) -> &Path {
        self.dir.path()
    }

    pub fn text(&self, file: &str) -> String {
        std::fs::read_to_string(self.root().join(file)).unwrap()
    }

    pub async fn live(&self) -> Arc<LiveDoc> {
        self.engine.docs.open("motion:c").await.unwrap()
    }

    pub fn contents(&self, doc: &Doc) -> Contents {
        self.module.store().contents(doc).unwrap()
    }

    pub async fn call(&self, name: &str, args: Value) -> (bool, Value) {
        let message = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": { "name": name, "arguments": args } });
        let answer = canvas_engine::mcp::handle(&self.engine, message).await.unwrap();
        let result = &answer["result"];
        match result["isError"] == true {
            true => (false, result["content"][0]["text"].clone()),
            false => (true, result["structuredContent"].clone()),
        }
    }
}

impl Project {
    /// Ask the page's routes, as a page does. Answers with the status and the body.
    pub async fn ask(&self, request: &str, kind: &str, body: &[u8]) -> (u16, Vec<u8>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let port = match self.engine.addr() {
            Some(at) => at.port(),
            None => {
                canvas_engine::hub::start(&self.engine).await.unwrap();
                self.engine.addr().unwrap().port()
            }
        };
        let head = format!(
            "{request} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nX-Canvas-Token: {}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            self.engine.token(),
            body.len(),
        );
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        stream.write_all(head.as_bytes()).await.unwrap();
        stream.write_all(body).await.unwrap();
        let mut answer = Vec::new();
        stream.read_to_end(&mut answer).await.unwrap();
        let end = answer.windows(4).position(|four| four == b"\r\n\r\n").unwrap();
        let head = std::str::from_utf8(&answer[..end]).unwrap();
        let status = head.split(' ').nth(1).unwrap().parse().unwrap();
        (status, answer[end + 4..].to_vec())
    }

    /// The same with JSON both ways.
    pub async fn ask_json(&self, request: &str, body: &str) -> (u16, Value) {
        let (status, body) = self.ask(request, "application/json", body.as_bytes()).await;
        (status, serde_json::from_slice(&body).unwrap())
    }
}

/// A WAV file of a steady tone, mono, at 8,000 samples a second, silent before `from` seconds.
pub fn tone(seconds: f64, from: f64) -> Vec<u8> {
    let samples: Vec<i16> = (0..(seconds * 8000.0) as u32)
        .map(|n| f64::from(n) / 8000.0)
        .map(|t| if t < from { 0.0 } else { (t * 440.0 * std::f64::consts::TAU).sin() * 8000.0 })
        .map(|sample| sample as i16)
        .collect();
    let size = samples.len() as u32 * 2;
    let mut out = b"RIFF".to_vec();
    out.extend((36 + size).to_le_bytes());
    out.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    out.extend([8000u32, 16000].map(u32::to_le_bytes).concat());
    out.extend(b"\x02\0\x10\0data");
    out.extend(size.to_le_bytes());
    out.extend(samples.iter().flat_map(|sample| sample.to_le_bytes()));
    out
}

/// Change a clip as `origin`, in one transaction.
pub fn change(project: &Project, doc: &Doc, origin: &str, edit: impl FnOnce(&mut Contents)) {
    use canvas_engine::yrs::Transact;
    let from = project.contents(doc);
    let mut to = from.clone();
    edit(&mut to);
    live::change(&mut doc.transact_mut_with(origin), &from, &to);
}

/// Wait until `done`, for what the file watcher brings.
pub async fn until(mut done: impl FnMut() -> bool) {
    for _ in 0..200 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("it did not happen in 5 seconds");
}

/// The engine that draws. The tests for Windows run on another machine than the one that built them.
pub fn program() -> PathBuf {
    let given = std::env::var_os("MOTION_CANVAS_ENGINE");
    given.map_or_else(|| env!("CARGO_BIN_EXE_motion-canvas-engine").into(), PathBuf::from)
}
