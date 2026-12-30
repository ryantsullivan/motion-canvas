use crate::is_plain_id;

/// The file that makes a folder a clip.
pub const MANIFEST: &str = "clip.json";

/// The narration and what each scene says, in Markdown.
pub const SCRIPT: &str = "script.md";

/// The folders whose files are part of the live clip.
pub const FOLDERS: [&str; 6] = ["scenes", "parts", "captions", "data", "comments", "suggestions"];

/// Where exports go. It is kept out of git.
pub const BUILD: &str = "build";

/// The largest file beside `clip.json` that is part of the live clip, in bytes.
pub const LARGEST: u64 = 1 << 20;

/// The file with a scene's code.
pub fn code_file(scene: &str) -> String {
    format!("scenes/{scene}.tsx")
}

/// The file with a scene's timing.
pub fn timeline_file(scene: &str) -> String {
    format!("scenes/{scene}.timeline.json")
}

/// The file of a drawing that scenes share.
pub fn part_file(part: &str) -> String {
    format!("parts/{part}.tsx")
}

/// The file of a comment thread.
pub fn comment_file(thread: &str) -> String {
    format!("comments/{thread}.json")
}

/// The file of a change that Claude suggests.
pub fn suggestion_file(id: &str) -> String {
    format!("suggestions/{id}.json")
}

/// A file beside `clip.json`, by what it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileKind<'a> {
    /// The code of this scene.
    Code(&'a str),
    /// The timing of this scene.
    Timeline(&'a str),
    /// The code of a drawing that scenes share, by this name.
    Part(&'a str),
    /// The script, captions, or rows that a chart draws.
    Text,
    /// The comment thread with this id.
    Comments(&'a str),
    /// The suggestion with this id.
    Suggestion(&'a str),
}

/// What the file at `path`, from the clip's folder, is to a clip. `None` for one that is not part of
/// the live clip, such as a video in `media/`.
pub fn file_kind(path: &str) -> Option<FileKind<'_>> {
    if path == SCRIPT {
        return Some(FileKind::Text);
    }
    let (folder, name) = path.split_once('/')?;
    match folder {
        "scenes" => {
            let (id, kind): (_, fn(_) -> _) = match name.strip_suffix(".timeline.json") {
                Some(id) => (id, FileKind::Timeline),
                None => (name.strip_suffix(".tsx")?, FileKind::Code),
            };
            is_plain_id(id).then(|| kind(id))
        }
        "parts" => name.strip_suffix(".tsx").filter(|id| is_plain_id(id)).map(FileKind::Part),
        "captions" => is_plain_name(name, &["json", "vtt", "srt"]).then_some(FileKind::Text),
        "data" => is_plain_name(name, &["csv", "json"]).then_some(FileKind::Text),
        "comments" | "suggestions" => {
            let id = name.strip_suffix(".json").filter(|id| is_plain_id(id))?;
            Some(if folder == "comments" {
                FileKind::Comments(id)
            } else {
                FileKind::Suggestion(id)
            })
        }
        _ => None,
    }
}

/// A file name of letters, digits, dots, hyphens and underscores with one of these endings.
fn is_plain_name(name: &str, endings: &[&str]) -> bool {
    let Some((stem, ending)) = name.rsplit_once('.') else { return false };
    endings.contains(&ending)
        && !stem.is_empty()
        && !stem.starts_with('.')
        && name.len() <= 128
        && stem.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_files_of_a_clip() {
        assert_eq!(file_kind(&code_file("intro")), Some(FileKind::Code("intro")));
        assert_eq!(file_kind(&timeline_file("intro")), Some(FileKind::Timeline("intro")));
        assert_eq!(file_kind(&part_file("loaf")), Some(FileKind::Part("loaf")));
        assert_eq!(file_kind(&comment_file("t-1")), Some(FileKind::Comments("t-1")));
        assert_eq!(file_kind(&suggestion_file("s-1")), Some(FileKind::Suggestion("s-1")));
        for text in [
            "script.md",
            "captions/en-US.json",
            "captions/en.vtt",
            "data/Days_by.month.csv",
            "data/a.json",
        ] {
            assert_eq!(file_kind(text), Some(FileKind::Text), "{text}");
        }
        for other in [
            "clip.json",
            "media/a.csv",
            "scenes/A.tsx",
            "scenes/../a.tsx",
            "scenes/a/b.tsx",
            "data/../clip.json",
            "data/.hidden.csv",
            "data/.csv",
            "parts/Loaf.tsx",
            "parts/loaf.timeline.json",
            "captions/en.txt",
            "script.md/",
            "comments/T 1.json",
            "suggestions/s-1.md",
        ] {
            assert_eq!(file_kind(other), None, "{other}");
        }
    }
}
