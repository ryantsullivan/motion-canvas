//! What the page of every file in the project asks of clips.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use canvas_engine::docs::write_atomic;
use canvas_engine::yrs::Transact;
use canvas_engine::{
    About, Can, Engine, Files, How, Passage, Place, ToolError, Use, Waiting, async_trait, doc_key,
    place_for,
};
use clip_model::{
    BUILD, Clip, FOLDERS, FileKind, MANIFEST, ReadError, SCRIPT, code_file, file_kind, narration,
    unplaced,
};
use serde::Serialize;
use serde_json::json;

use crate::code::outline;
use crate::data::{FOLDER, all_rows, is_rows, rows_of};
use crate::history::PERSON;
use crate::live;
use crate::module::{KIND, MotionModule, holds_clip};
use crate::store::{inside, read_folder, read_threads};
use crate::tools::blocking;

/// What a copy does without: what was made of the clip, and what people said about it.
const LEFT_OUT: [&str; 4] = [BUILD, "published", "comments", "suggestions"];

/// Why a clip cannot be opened, in plain sentences for the person.
pub(crate) fn trouble(why: &ReadError) -> String {
    match why {
        ReadError::Newer(_) => {
            "It was made with a newer version of motion-canvas. Update the plugin to open it."
                .into()
        }
        ReadError::Broken(_) => {
            format!("Its file {MANIFEST} is damaged. Ask the AI to repair it.")
        }
    }
}

/// What Claude is asked when clip.json is damaged.
fn please_mend(path: &str) -> String {
    format!(
        "Please repair the clip in {path}. Its file {MANIFEST} is damaged, so it does not open."
    )
}

/// Why what is changed in the open clip does not reach its files.
#[derive(Debug, Serialize)]
pub(crate) struct Unkept {
    /// In plain words, for the person.
    why: String,
    /// What to ask Claude, when Claude can put it right.
    ask: Option<String>,
    /// Whether the open clip can take the place of the damaged file.
    over: bool,
}

/// Look at the files of a clip whose last save left something out.
pub(crate) fn unkept(root: &Path, path: &str) -> Unkept {
    let read = std::fs::read(root.join(path).join(MANIFEST));
    let text = read.as_deref().map(String::from_utf8_lossy).unwrap_or_default();
    match read.as_deref().map(Clip::read) {
        Ok(Err(ReadError::Broken(_))) => Unkept {
            why: if text.contains("<<<<<<< ") {
                format!("The file {MANIFEST} still has both sides of a git merge in it.")
            } else {
                format!("The file {MANIFEST} is damaged.")
            },
            ask: Some(please_mend(path)),
            over: true,
        },
        Ok(Err(ReadError::Newer(_))) => Unkept {
            why: "A newer version of motion-canvas has changed the clip. Update the plugin.".into(),
            ask: None,
            over: false,
        },
        _ => Unkept {
            why: "One of the clip's files cannot be read or written.".into(),
            ask: Some(format!(
                "The canvas cannot save the clip in {path}. Please find out which of its files cannot \
                 be read or written, and put that right."
            )),
            over: false,
        },
    }
}

/// What in the clip waits for the person.
fn waiting(root: &Path, path: &str) -> Waiting {
    let (threads, _) = read_threads(root, path);
    let answered = threads.values().filter(|thread| {
        thread.status == canvas_talk::Status::Open
            && thread.last().is_some_and(|last| last.author.is_claude())
    });
    let suggestions = std::fs::read_dir(root.join(path).join("suggestions"));
    let suggestions = suggestions.into_iter().flatten().flatten().filter(|entry| {
        let file = format!("suggestions/{}", entry.file_name().to_string_lossy());
        matches!(file_kind(&file), Some(FileKind::Suggestion(_)))
    });
    Waiting { suggestions: suggestions.count() as u32, answers: answered.count() as u32 }
}

fn about(root: &Path, path: &str) -> About {
    let folder = root.join(path);
    let bytes = std::fs::read(folder.join(MANIFEST));
    let read = bytes.map_err(|e| ReadError::Broken(e.to_string())).and_then(|b| Clip::read(&b));
    match read {
        Ok(clip) => {
            let scenes = clip.scenes.len();
            let built = |id: &str| folder.join(code_file(id)).is_file();
            About {
                cover: clip.scenes.iter().any(|scene| !scene.hidden && built(&scene.id)),
                title: clip.title,
                size: Some(format!("{scenes} {}", if scenes == 1 { "scene" } else { "scenes" })),
                waiting: waiting(root, path),
                ..About::default()
            }
        }
        Err(why) => About {
            problem: Some(trouble(&why)),
            ask: matches!(why, ReadError::Broken(_)).then(|| please_mend(path)),
            ..About::default()
        },
    }
}

/// What is said and shown in a clip, scene by scene: the words of its card and those in its code.
fn passages(root: &Path, path: &str) -> Vec<Passage> {
    // A clip that cannot be read says so on its card, and has nothing to find.
    let Some(contents) = read_folder(root, path, None).0 else { return Vec::new() };
    let script = contents.files.get(SCRIPT).map_or("", String::as_str);
    // The page opens the view that has it. No scene has a name like these.
    let whole = |words: &str| Place { at: format!(":{words}"), words: words.into() };
    let mut out = vec![Passage { place: whole("claim"), text: contents.clip.claim.clone() }];
    for (n, scene) in contents.clip.scenes.iter().enumerate() {
        let source = contents.files.get(&code_file(&scene.id));
        let shown = source.and_then(|source| outline(&scene.id, source).ok()).unwrap_or_default();
        let mut texts = vec![scene.name.clone(), scene.words.clone(), scene.picture.clone()];
        texts.extend(shown.into_iter().map(|element| element.texts.join(" ")));
        texts.extend(narration(script, &scene.id));
        texts.retain(|text| !text.trim().is_empty());
        let place = Place { at: scene.id.clone(), words: format!("scene {}", n + 1) };
        out.push(Passage { place, text: texts.join("\n") });
    }
    // What is said in no scene that is there.
    let scenes: Vec<_> = contents.clip.scenes.iter().map(|scene| &*scene.id).collect();
    let rest = unplaced(script, &scenes).unwrap_or_default();
    out.push(Passage { place: whole("narration"), text: rest });
    out.retain(|passage| !passage.text.trim().is_empty());
    out
}

/// Copy what is in a folder, but for the names in `without`. What a link leads to is copied in its place, as
/// the clip shows that. A link that leads outside the project is left out, and so is one to nothing: the
/// canvas reads neither.
fn copy_folder(root: &Path, from: &Path, to: &Path, without: &[&str]) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    // A link to a folder that this one is in, such as the project, would bring the copy into the copy.
    let mut through: Vec<_> =
        from.canonicalize()?.ancestors().skip(1).map(Path::to_path_buf).collect();
    through.push(to.canonicalize()?);
    copy_within(root, from, to, without, &mut through)
}

/// The same, inside the folders in `through`, so that a link to one of those is not followed for ever.
fn copy_within(
    root: &Path,
    from: &Path,
    to: &Path,
    without: &[&str],
    through: &mut Vec<PathBuf>,
) -> std::io::Result<()> {
    let real = from.canonicalize()?;
    if through.contains(&real) {
        return Ok(());
    }
    through.push(real);
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let (path, name) = (entry.path(), entry.file_name());
        if without.iter().any(|left| name == *left) {
            continue;
        }
        if entry.file_type()?.is_symlink() && !(path.exists() && inside(root, &path)) {
            continue;
        }
        let kind = std::fs::metadata(&path)?;
        if kind.is_dir() {
            copy_within(root, &path, &to.join(name), &[], through)?;
        } else if kind.is_file() {
            std::fs::copy(path, to.join(name))?;
        }
    }
    through.pop();
    Ok(())
}

/// Copy the clip at `from` to the new folder `to`.
fn copy(root: &Path, from: &str, to: &str, title: &str) -> Result<(), ToolError> {
    let failed = |why: String| ToolError::new(format!("The clip was not copied: {why}."));
    let (from, to) = (root.join(from), root.join(to));
    let bytes = std::fs::read(from.join(MANIFEST)).map_err(|e| failed(e.to_string()))?;
    let mut clip = Clip::read(&bytes).map_err(|e| failed(format!("its {MANIFEST} {e}")))?;
    clip.title = title.into();
    let mut without = LEFT_OUT.to_vec();
    without.push(MANIFEST);
    // Fails when there is something, which then is not ours to clear away.
    std::fs::create_dir(&to).map_err(|e| failed(e.to_string()))?;
    // The manifest comes last, since it is what makes the folder a clip.
    let made = copy_folder(root, &from, &to, &without)
        .and_then(|()| write_atomic(&to.join(MANIFEST), &clip.to_file()));
    made.map_err(|e| {
        let _ = std::fs::remove_dir_all(&to);
        failed(e.to_string())
    })
}

#[async_trait]
impl Files for MotionModule {
    fn can(&self) -> Can {
        Can { show: true, ..Can::ALL }
    }

    fn about(&self, _engine: &Engine, path: &str) -> Option<About> {
        holds_clip(&self.root, path).then(|| about(&self.root, path))
    }

    fn passages(&self, _engine: &Engine, path: &str) -> Option<Vec<Passage>> {
        Some(passages(&self.root, path))
    }

    async fn begin(&self, engine: &Arc<Engine>, title: &str) -> Result<String, ToolError> {
        let path = place_for(engine, KIND, "clips", title, "clip", "");
        self.new_clip(engine, &json!({ "path": path, "title": title })).await?;
        Ok(path)
    }

    async fn rename(&self, engine: &Arc<Engine>, path: &str, title: &str) -> Result<(), ToolError> {
        let live = self.open(engine, path).await?;
        {
            let mut txn = live.doc().transact_mut_with(PERSON);
            let from = live::read(&txn, None)?;
            let mut to = from.clone();
            to.clip.title = title.into();
            live::change(&mut txn, &from, &to);
        }
        engine.docs.flush(&doc_key(KIND, path)).await.map_err(|e| {
            ToolError::new(format!("The title is new, but it is not saved yet: {e:#}."))
        })
    }

    async fn copy(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        title: &str,
    ) -> Result<String, ToolError> {
        if !inside(&self.root, &self.root.join(path)) {
            return Err(ToolError::new("The clip was not copied: it is outside the project."));
        }
        // What was changed a moment ago comes along.
        engine
            .docs
            .flush(&doc_key(KIND, path))
            .await
            .map_err(|e| ToolError::new(format!("The clip was not copied: {e:#}.")))?;
        let folder = path.rsplit_once('/').map_or("", |(folder, _)| folder);
        let to = place_for(engine, KIND, folder, title, "clip", "");
        let (root, from, at) = (self.root.clone(), path.to_string(), to.clone());
        let title = title.to_string();
        blocking(move || copy(&root, &from, &at, &title)).await??;
        Ok(to)
    }

    /// All that is the clip's, with its videos, sounds and exports. Something else that somebody keeps in the
    /// folder stays there.
    fn parts(&self, _engine: &Engine, path: &str) -> Option<Vec<PathBuf>> {
        let folder = self.root.join(path);
        let made = [MANIFEST, SCRIPT, ".gitignore", "media", "published", BUILD];
        Some(made.into_iter().chain(FOLDERS).map(|part| folder.join(part)).collect())
    }

    /// The workbooks that it has rows from, by the scenes that show them. A clip keeps a copy, so it goes
    /// on without the workbook.
    fn uses(&self, _engine: &Engine, path: &str) -> Option<Vec<Use>> {
        let contents = read_folder(&self.root, path, None).0?;
        // Rows that cannot be read do not say where they are from, so neither can this.
        for entry in std::fs::read_dir(self.root.join(path).join("data")).into_iter().flatten() {
            let file = format!("{FOLDER}{}", entry.ok()?.file_name().to_string_lossy());
            if is_rows(&file) && !contents.files.contains_key(&file) {
                return None;
            }
        }
        let mut out = Vec::new();
        for (name, rows) in all_rows(&contents) {
            let Some(source) = rows.ok()?.source else { continue };
            let one = Use {
                kind: Some("sheet".into()),
                path: source.workbook,
                view: Some(source.range).filter(|range| !range.is_empty()),
                how: How::Copied,
                place: None,
            };
            let before = out.len();
            for (n, scene) in contents.clip.scenes.iter().enumerate() {
                let code = contents.files.get(&code_file(&scene.id));
                if code.is_some_and(|code| {
                    rows_of(&contents.files, code).iter().any(|(shown, _)| *shown == name)
                }) {
                    let place = Place { at: scene.id.clone(), words: format!("scene {}", n + 1) };
                    out.push(Use { place: Some(place), ..one.clone() });
                }
            }
            if out.len() == before {
                out.push(one);
            }
        }
        Some(out)
    }

    async fn cover(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        _dark: bool,
    ) -> Result<Option<Vec<u8>>, ToolError> {
        self.cover(engine, path).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Asked when the test runs, since the tests for Windows run on another machine than they are built on.
    fn examples() -> PathBuf {
        Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../examples")
    }

    #[test]
    fn a_clip_says_what_is_in_its_scenes() {
        let examples = examples();
        let all = passages(&examples, "quick-access");
        let scene = all.iter().find(|p| p.place.at == "the-ask");
        let scene = scene.unwrap_or_else(|| panic!("the scene is not there"));
        assert_eq!(scene.place.words, "scene 3");
        // Its name and card, and what its code draws.
        assert!(scene.text.starts_with("The ask\nAsk for access before the first day."));
        assert!(scene.text.contains("Day 15"), "{}", scene.text);
        // What is said in a scene is found there, and a title of the script is not said.
        let script = std::fs::read_to_string(examples.join("quick-access/script.md")).unwrap();
        assert!(scene.text.ends_with(&narration(&script, "the-ask").unwrap()));
        assert!(all.iter().all(|p| p.place.words != "narration"));
    }

    #[cfg(unix)]
    #[test]
    fn what_leads_outside_the_project_is_not_read() {
        let examples = examples();
        let (project, home) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let clip = project.path().join("clip");
        copy_folder(&examples, &examples.join("quick-access"), &clip, &[]).unwrap();
        std::fs::write(home.path().join("private.md"), "Private").unwrap();
        std::fs::remove_file(clip.join("script.md")).unwrap();
        std::os::unix::fs::symlink(home.path().join("private.md"), clip.join("script.md")).unwrap();
        let all = passages(project.path(), "clip");
        assert!(!all.is_empty());
        assert!(all.iter().all(|passage| !passage.text.contains("Private")));
    }

    #[cfg(unix)]
    #[test]
    fn a_copy_has_what_links_in_the_project_lead_to() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        let link = |to: &str, at: &str| {
            std::os::unix::fs::symlink(root.join(to), root.join(at)).unwrap();
        };
        for folder in ["a/media", "shared/more"] {
            std::fs::create_dir_all(root.join(folder)).unwrap();
        }
        std::fs::write(root.join("a").join(MANIFEST), Clip::new("A").to_file()).unwrap();
        std::fs::write(root.join("shared/more/intro.mp4"), "film").unwrap();
        link("shared/more/intro.mp4", "a/media/intro.mp4");
        link("shared/more", "a/media/more");
        link("a", "a/media/round");
        link("", "a/media/project");
        link("b", "a/media/copy");
        link("nothing", "a/media/gone");
        copy(root, "a", "b", "B").unwrap();
        let read = |file: &str| std::fs::read_to_string(root.join("b/media").join(file)).ok();
        assert_eq!(read("intro.mp4").as_deref(), Some("film"));
        assert_eq!(read("more/intro.mp4").as_deref(), Some("film"));
        for left in ["gone", "round", "project", "copy"] {
            assert!(!root.join("b/media").join(left).exists(), "{left}");
        }
    }

    #[test]
    fn a_copy_leaves_out_what_was_made_of_the_clip_and_said_about_it() {
        let examples = examples();
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        copy_folder(&examples, &examples.join("quick-access"), &root.join("a"), &[]).unwrap();
        for file in ["build/a.mp4", "published/v1/a.mp4", "comments/t-1.json", "media/build/a.mp4"]
        {
            let file = root.join("a").join(file);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "x").unwrap();
        }
        copy(root, "a", "b", "Another").unwrap();
        let has = |file: &str| root.join("b").join(file).exists();
        assert!(!has("build") && !has("published") && !has("comments"));
        assert!(has("scenes/the-ask.tsx") && has("media/build/a.mp4"));
        assert_eq!(about(root, "b").title, "Another");
        assert!(copy(root, "a", "b", "Third").is_err(), "it never takes the place of another");
        assert_eq!(about(root, "b").title, "Another");
    }

    #[test]
    fn says_in_plain_words_that_a_clip_is_damaged_and_what_waits_in_it() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        let write = |file: &str, text: &str| {
            let file = root.join("c").join(file);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, text).unwrap();
        };
        write(MANIFEST, "{");
        let said = about(root, "c");
        assert_eq!(
            said.problem.unwrap(),
            "Its file clip.json is damaged. Ask the AI to repair it."
        );
        assert!(said.ask.unwrap().contains("the clip in c."));
        write(MANIFEST, r#"{ "version": 99 }"#);
        let said = about(root, "c");
        assert!(said.problem.unwrap().contains("newer version") && said.ask.is_none());

        let examples = examples();
        copy_folder(&examples, &examples.join("quick-access"), &root.join("d"), &[]).unwrap();
        assert_eq!(about(root, "d").waiting, Waiting::default());
        let say = |(n, kind): (usize, &&str)| {
            json!({ "id": kind, "author": { "kind": kind, "name": "Dana" }, "body": "Hello",
                "createdAt": format!("2026-01-02T09:0{n}:00Z") })
        };
        let thread = |status: &str, said: &[&str]| {
            let comments: Vec<_> = said.iter().enumerate().map(say).collect();
            json!({ "version": 1, "status": status, "comments": comments, "anchor": {} })
                .to_string()
        };
        std::fs::create_dir_all(root.join("d/comments")).unwrap();
        std::fs::create_dir_all(root.join("d/suggestions")).unwrap();
        let add = |file: &str, text: &str| std::fs::write(root.join("d").join(file), text).unwrap();
        add("comments/t-1.json", &thread("open", &["person", "claude"]));
        add("comments/t-2.json", &thread("open", &["claude", "person"]));
        add("comments/t-3.json", &thread("resolved", &["person", "claude"]));
        add("suggestions/s-1.json", r#"{ "version": 1, "createdAt": "x", "changes": [] }"#);
        assert_eq!(about(root, "d").waiting, Waiting { suggestions: 1, answers: 1 });
    }
}
