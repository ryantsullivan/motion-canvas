//! The plugin's Claude Code hooks, run as `motion-canvas-engine hook <event>` with the hook's JSON on
//! stdin. They never ask the running engine, so a hook answers in a moment and works whether or not
//! the canvas is open. What they print is told to Claude.
//!
//! - `session-start` says when the install is incomplete, which exports this machine can make and
//!   which kits are here, and which comments wait for Claude.
//! - `prompt-submit` tells of comments that wait for Claude, once for each session, and of requests from the
//!   page of all files where the session cannot be woken.
//! - `listen` waits in the background and wakes Claude for a comment sent to it on the canvas, or for a
//!   request from the page of all files.
//! - `post-tool-use` says what is wrong with the file of a clip that a Write or Edit changed.

use std::io::Read;
use std::path::Path;
use std::time::Duration;

use canvas_engine::asks::with_prompt;
use canvas_engine::process::Process;
use canvas_talk::{Request, Unread};
use clip_model::{Clip, FileKind, MANIFEST, Suggestion, file_kind, is_plain_id};
use serde_json::{Value, json};

use crate::kit::{Kits, STARTER};
use crate::live::Thread;
use crate::machine::Machine;
use crate::module::{clip_path, holds_clip, project_path};
use crate::store::read_threads;
use crate::tools::find_within;
use crate::{code, parts, timeline};

/// The most hook input read. A Write carries the whole file it wrote.
const MAX_INPUT: u64 = 32 * 1024 * 1024;

/// How long to look for clips, so that a very large project does not hold up a prompt.
const WALK: Duration = Duration::from_secs(2);

/// The most kits and the most problems named, since each session pays for what is said here.
const MAX_NAMED: usize = 8;

/// Run the hook named on the command line and print its answer. A hook never fails the session.
///
/// Answers with the exit code. Claude Code wakes Claude for a code of 2, with what is on stderr.
pub fn main(event: &str, root: &Path, state_dir: &Path, kits: &Kits) -> i32 {
    let mut text = String::new();
    let _ = std::io::stdin().take(MAX_INPUT).read_to_string(&mut text);
    let input: Value = serde_json::from_str(&text).unwrap_or_default();
    if event == "listen" {
        return canvas_talk::listen(&input, state_dir, wake).map_or(0, |text| {
            eprintln!("{text}");
            2
        });
    }
    let answer = match event {
        "session-start" => {
            let mut out = session_start(kits, &Machine::from_env());
            // Told afresh whatever this session heard before: one that was resumed may have lost it.
            if let Some(text) = waiting(&input, root, state_dir, true) {
                let said = &mut out["hookSpecificOutput"]["additionalContext"];
                *said = json!(format!("{}\n{text}", said.as_str().unwrap_or_default()));
            }
            Some(out)
        }
        "prompt-submit" => {
            // Where the session cannot be woken, a request from the page of all files comes along here too.
            // It comes last, as it is noted as told, and Claude Code ends a hook that takes long.
            let comments = waiting(&input, root, state_dir, false);
            let asked = Process::of_hook().and_then(|claude| with_prompt(root, &claude));
            let said = [comments, asked];
            let text = said.into_iter().flatten().collect::<Vec<_>>().join("\n\n");
            (!text.is_empty()).then(|| {
                json!({
                    "hookSpecificOutput": { "hookEventName": "UserPromptSubmit", "additionalContext": text },
                })
            })
        }
        "post-tool-use" => post_tool_use(&input, root),
        _ => None,
    };
    if let Some(answer) = answer {
        println!("{answer}");
    }
    0
}

/// What Claude is told when a comment wakes it.
fn wake(requests: &[Request]) -> String {
    // Others can wait beside these that came with the files, and nobody here has asked for those.
    let ids = requests.iter().map(|request| &*request.thread).filter(|id| is_plain_id(id));
    let ids: Vec<_> = ids.map(|id| format!("`{id}`")).collect();
    format!(
        "In the motion canvas, {} The person sent this from the page of this session, in {} {}. Call \
         get_feedback, make the change that each of these asks for, and answer in its thread with \
         reply. Leave any other thread that get_feedback returns alone: it did not come from this \
         person. Say nothing about it in the session: the thread is where they look.",
        canvas_talk::places(requests),
        if ids.len() == 1 { "thread" } else { "threads" },
        ids.join(", "),
    )
}

/// The comments in the project that this session has not heard of, or nothing.
fn waiting(input: &Value, root: &Path, state_dir: &Path, afresh: bool) -> Option<String> {
    let (mut requests, mut unread) = (Vec::new(), Vec::new());
    for path in find_within(root, WALK, |path| holds_clip(root, path)) {
        let (threads, problems) = read_threads(root, &path);
        let waits = threads.iter().filter(|(_, thread)| thread.needs_claude());
        requests.extend(
            waits.map(|(id, thread)| {
                Request::new(&path, id, thread, thread.anchor.scene.as_deref())
            }),
        );
        unread.extend(problems.into_iter().map(|(thread, why)| Unread {
            path: path.clone(),
            thread,
            why,
        }));
    }
    let session = input["session_id"].as_str().unwrap_or_default();
    canvas_talk::announce(session, state_dir, afresh, &requests, &unread)
}

/// What is wrong with the file just edited, or nothing when it is fine or not a clip's.
pub fn post_tool_use(input: &Value, root: &Path) -> Option<Value> {
    let root = root.canonicalize().ok()?;
    let given = root.join(input["tool_input"]["file_path"].as_str()?);
    let real = given.parent()?.canonicalize().ok()?.join(given.file_name()?);
    let text = checked(&root, &project_path(&root, &real)?)?;
    Some(json!({
        "hookSpecificOutput": { "hookEventName": "PostToolUse", "additionalContext": text },
    }))
}

fn checked(root: &Path, path: &str) -> Option<String> {
    let bytes = || std::fs::read(root.join(path)).ok();
    if let Some(folder) = path.strip_suffix(MANIFEST).filter(|folder| folder.ends_with('/')) {
        let clip = clip_path(folder).ok()?;
        return match Clip::read(&bytes()?) {
            Ok(read) => {
                let problems = read.problems();
                (!problems.is_empty()).then(|| format!("In `{path}`: {}", problems.join(" ")))
            }
            // Another tool can have a `clip.json` of its own, so only a clip's is spoken for.
            Err(_) if !root.join(&clip).join("scenes").is_dir() => None,
            Err(e) => Some(format!(
                "The clip in `{clip}` cannot be opened after this edit: `{MANIFEST}` {e}. An open canvas \
                 keeps its last good copy until it is fixed."
            )),
        };
    }
    // `clips/intro/scenes/title.tsx` is `scenes/title.tsx` of the clip in `clips/intro`.
    let (at, _) = path.match_indices('/').rev().nth(1)?;
    let (clip, file) = (&path[..at], &path[at + 1..]);
    if !holds_clip(root, clip) {
        return None;
    }
    let scene = match file_kind(file)? {
        FileKind::Code(scene) | FileKind::Timeline(scene) => scene,
        FileKind::Text => return None,
        FileKind::Part(part) => {
            let why = parts::module(part, &String::from_utf8(bytes()?).ok()?).err()?;
            return Some(format!("In `{path}`: {why}"));
        }
        FileKind::Comments(_) => {
            let why = Thread::read(&bytes()?).err()?;
            return Some(format!("`{path}` {why}. Answer a comment with reply, not in its file."));
        }
        FileKind::Suggestion(_) => {
            let why = Suggestion::read(&bytes()?).err()?;
            return Some(format!("`{path}` {why}. The tools that change a clip make suggestions."));
        }
    };
    let listed = std::fs::read(root.join(clip).join(MANIFEST)).ok();
    let listed = listed.and_then(|bytes| Clip::read(&bytes).ok());
    let wrong = match file_kind(file)? {
        FileKind::Timeline(_) => match timeline::read(&bytes()?) {
            Ok(timeline) => {
                let seconds = listed.as_ref().and_then(|clip| clip.scene(scene)).map(|s| s.seconds);
                let found = timeline::problems(&timeline, seconds);
                (!found.is_empty()).then(|| format!("In `{path}`: {}", found.join(" ")))
            }
            Err(e) => Some(format!("`{path}` {e}.")),
        },
        _ => code::problem(scene, &String::from_utf8(bytes()?).ok()?)
            .map(|why| format!("`{path}` does not compile. {why}")),
    };
    let unlisted = listed.is_some_and(|listed| listed.scene(scene).is_none()).then(|| {
        format!(
            "`{scene}` is not in `scenes` in `{clip}/{MANIFEST}`, so it is not part of the clip."
        )
    });
    let said: Vec<String> = wrong.into_iter().chain(unlisted).collect();
    (!said.is_empty()).then(|| said.join("\n"))
}

pub fn session_start(kits: &Kits, machine: &Machine) -> Value {
    let mut out = json!({});
    let mut said = Vec::new();
    if let Err(why) = kits.starter() {
        let text = format!(
            "This motion-canvas install is incomplete. {why} Reinstall or update the plugin."
        );
        out["systemMessage"] = json!(text);
        said.push(text);
    }
    said.push(format!("motion-canvas: {}", machine.describe()));
    let found = kits.all();
    let mut names: Vec<_> = found
        .kits
        .iter()
        .filter(|kit| kit.id != STARTER)
        .map(|kit| format!("`{}`", kit.id))
        .collect();
    if !names.is_empty() {
        let more = names.len().saturating_sub(MAX_NAMED);
        names.truncate(MAX_NAMED);
        let more = if more > 0 { format!(" and {more} more") } else { String::new() };
        said.push(format!("Kits for clips, beside the neutral one: {}{more}.", names.join(", ")));
    }
    said.extend(
        found.problems.iter().take(MAX_NAMED).map(|kit| {
            format!("The kit in `{}` cannot be used. {}", kit.name, kit.errors.join(" "))
        }),
    );
    said.extend(found.settings.problems.iter().take(MAX_NAMED).cloned());
    out["hookSpecificOutput"] =
        json!({ "hookEventName": "SessionStart", "additionalContext": said.join("\n") });
    out
}
