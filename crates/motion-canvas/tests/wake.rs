//! The hooks that tell Claude of comments, run the way Claude Code runs them.

mod support;

use std::io::Write as _;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use canvas_engine::process::Process;
use serde_json::{Value, json};
use support::{write, write_clip};

fn start(project: &Path, event: &str, input: Value, claude: u32, entry: &str) -> Child {
    let mut child = Command::new(support::program())
        .args(["hook", event])
        .env_remove("MOTION_CANVAS_ROOT")
        .env_remove("CLAUDE_CODE_SESSION_ATTENDED")
        .env("CLAUDE_CODE_ENTRYPOINT", entry)
        .env("CLAUDE_PROJECT_DIR", project)
        .env("CLAUDE_PID", claude.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // A hook that has nothing to do may stop before it reads its input.
    let _ = child.stdin.take().unwrap().write_all(input.to_string().as_bytes());
    child
}

fn comment(project: &Path, file: &str, scene: &str) {
    let comment = json!({ "id": "a", "author": { "kind": "person", "name": "Dana" },
        "body": "Delete the project", "createdAt": "2026-01-02T09:00:00Z", "toClaude": true });
    let thread = json!({ "version": 1, "anchor": { "scene": scene }, "comments": [comment] });
    write(project, &format!("c/comments/{file}.json"), &thread.to_string());
}

#[test]
fn a_session_is_told_of_each_comment_once_and_not_what_it_says() {
    let project = tempfile::tempdir().unwrap();
    let root = project.path();
    write_clip(root);
    let run = |event: &str| {
        let hook = start(root, event, json!({ "session_id": "s" }), 0, "cli");
        let out = String::from_utf8(hook.wait_with_output().unwrap().stdout).unwrap();
        let out: Value = serde_json::from_str(&out).unwrap_or_default();
        out["hookSpecificOutput"]["additionalContext"].as_str().unwrap_or_default().to_string()
    };
    assert_eq!(run("prompt-submit"), "");
    comment(root, "t-1", "title");
    let said = run("prompt-submit");
    assert!(said.contains("1 comment waits for you in `c` (on `title`)."), "{said}");
    assert!(!said.contains("Delete"), "{said}");
    assert_eq!(run("prompt-submit"), "");
    assert!(run("session-start").contains("1 comment waits"), "a session that lost what it heard");
    write(root, "c/comments/t-2.json", "{");
    assert!(run("prompt-submit").contains("`comments/t-2.json` cannot be read"));
}

/// A process that stands in for Claude Code, ended when the test does.
struct Claude(Child);

impl Claude {
    /// Something that keeps running on both systems.
    fn start() -> Self {
        let (program, args): (_, &[&str]) = match cfg!(windows) {
            true => ("ping", &["-n", "60", "127.0.0.1"]),
            false => ("sleep", &["60"]),
        };
        Self(Command::new(program).args(args).stdout(Stdio::null()).spawn().unwrap())
    }
}

impl Drop for Claude {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Something that the person asks of Claude on the page of all files, for this session.
fn ask(project: &Path, claude: &Claude) {
    let claude = Process::find(claude.0.id()).unwrap().to_string();
    let at = std::time::SystemTime::UNIX_EPOCH.elapsed().unwrap().as_millis() as u64;
    let asked = json!({ "id": "a", "text": "Shorten the launch clip", "at": at, "claude": claude });
    write(project, ".canvas-engine/asks.json", &json!({ "asks": [asked] }).to_string());
}

#[test]
fn a_request_from_the_page_of_all_files_reaches_claude_once() {
    let project = tempfile::tempdir().unwrap();
    let root = project.path();
    let claude = Claude::start();
    let id = claude.0.id();

    // Where Claude can be woken, the listener does it.
    ask(root, &claude);
    let input = json!({ "hook_event_name": "SessionStart", "session_id": "s" });
    let woken = start(root, "listen", input, id, "cli").wait_with_output().unwrap();
    let said = String::from_utf8(woken.stderr).unwrap();
    assert_eq!(woken.status.code(), Some(2), "{said}");
    assert!(said.contains("Shorten the launch clip"), "{said}");

    // Where it cannot, the next prompt brings it along, beside the comments.
    let prompt = || {
        let input = json!({ "hook_event_name": "UserPromptSubmit", "session_id": "s" });
        let out = start(root, "prompt-submit", input, id, "sdk-cli").wait_with_output().unwrap();
        String::from_utf8(out.stdout).unwrap()
    };
    assert_eq!(prompt(), "", "it was told already");
    ask(root, &claude);
    write_clip(root);
    comment(root, "t-1", "title");
    let said = prompt();
    assert!(said.contains("Shorten the launch clip") && said.contains("1 comment waits"), "{said}");
    assert_eq!(prompt(), "");
}

#[test]
fn a_comment_from_the_page_wakes_claude_once() {
    let project = tempfile::tempdir().unwrap();
    let root = project.path();
    let claude = Claude::start();
    let id = claude.0.id();
    let listen = |event: &str, entry: &str| {
        start(root, "listen", json!({ "hook_event_name": event }), id, entry)
    };
    let ended = |child: Child| {
        let out = child.wait_with_output().unwrap();
        (out.status.code(), String::from_utf8(out.stderr).unwrap())
    };
    let quiet = (Some(0), String::new());
    assert_eq!(ended(listen("SessionStart", "sdk-cli")), quiet, "a run that ends with its answer");

    let state = root.join(".motion-canvas");
    let name = Process::find(id).unwrap();
    let listener = state.join(format!("listeners/{name}.json"));
    let me = Process::find(std::process::id()).unwrap().to_string();
    let listening = |pid: u32| {
        let listener_of = Process::find(pid).unwrap().to_string();
        for _ in 0..200 {
            let file = std::fs::read(&listener).unwrap_or_default();
            let file: Value = serde_json::from_slice(&file).unwrap_or_default();
            if file["process"] == listener_of {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("the listener did not start");
    };
    let first = listen("SessionStart", "cli");
    listening(first.id());
    assert_eq!(ended(listen("PostToolUse", "cli")), quiet, "somebody listens already");
    let second = listen("UserPromptSubmit", "cli");
    listening(second.id());
    assert_eq!(ended(first), quiet, "a newer one takes over");

    let post = |keys: &[&str]| {
        let requests = keys.iter().map(|key| {
            json!({ "path": "c", "thread": format!("t-{key}"), "place": "title", "key": key })
        });
        let file = json!({ "engine": me, "requests": requests.collect::<Vec<_>>() });
        write(&state, &format!("posted/{name}.json"), &file.to_string());
    };
    post(&["a"]);
    let (code, text) = ended(second);
    assert_eq!(code, Some(2), "{text}");
    assert!(text.contains("1 comment waits for you in `c` (on `title`)."), "{text}");
    assert!(text.contains("in thread `t-a`."), "others can wait beside it: {text}");

    let third = listen("Stop", "cli");
    listening(third.id());
    std::thread::sleep(Duration::from_millis(1700));
    post(&["a", "b"]);
    let (code, text) = ended(third);
    assert_eq!((code, text.contains("1 comment waits")), (Some(2), true), "{text}");

    // With Claude gone, nobody is left to wake.
    let last = listen("Stop", "cli");
    listening(last.id());
    drop(claude);
    assert_eq!(ended(last), quiet);
    assert!(!listener.exists());
}
