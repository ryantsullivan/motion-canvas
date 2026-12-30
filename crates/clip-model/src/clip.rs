use std::collections::HashSet;

use serde::{Deserialize, Serialize, Serializer};
use serde_json::{Map, Value};

/// The newest `clip.json` version this code reads and writes.
pub const VERSION: u32 = 1;

/// The kit of a clip that names none.
pub const DEFAULT_KIT: &str = "starter";

/// The smallest and largest side of a frame, in pixels.
pub const SIDE: std::ops::RangeInclusive<u32> = 16..=7680;

/// The frame rates a clip can have.
pub const FPS: std::ops::RangeInclusive<u32> = 1..=120;

/// The longest a scene can be, in seconds.
pub const LONGEST: f64 = 3600.0;

/// Fields this version does not know, kept in their order.
pub type Extra = Map<String, Value>;

/// `clip.json`: what the clip is, and its scenes in order. What is on a scene is in its TSX file, and
/// when things move in its timeline file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub version: u32,
    pub title: String,
    /// The one thing the clip says, in a sentence.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub claim: String,
    #[serde(default, skip_serializing_if = "Brief::is_blank")]
    pub brief: Brief,
    /// The id of the kit the clip takes its look from.
    #[serde(default = "default_kit")]
    pub kit: String,
    #[serde(default)]
    pub theme: Theme,
    #[serde(default)]
    pub size: Size,
    #[serde(default = "default_fps")]
    pub fps: u32,
    /// How Claude's edits land.
    #[serde(default)]
    pub mode: EditMode,
    /// Whether a person has changed the clip on the canvas, so that Claude suggests in the `auto` mode.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub touched: bool,
    /// In the order they play.
    pub scenes: Vec<Scene>,
    /// Music, effects, narration and other sound.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub audio: Vec<Cue>,
    #[serde(flatten)]
    pub extra: Extra,
}

fn default_kit() -> String {
    DEFAULT_KIT.into()
}

fn default_fps() -> u32 {
    30
}

/// What the person asked for.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Brief {
    /// Who watches.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub audience: String,
    /// Where it plays, such as a town hall or a web page.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub place: String,
    /// How long it should be.
    #[serde(default, skip_serializing_if = "Option::is_none", serialize_with = "seconds_some")]
    pub seconds: Option<f64>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Brief {
    fn is_blank(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    #[default]
    Light,
    Dark,
    /// A theme from a newer version, kept as it is and shown as light.
    #[serde(untagged)]
    Other(String),
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EditMode {
    /// Direct edits while Claude drafts; suggestions once the person has changed the clip.
    #[default]
    Auto,
    /// Every Claude edit is a suggestion.
    Suggest,
    /// Every Claude edit is direct.
    Direct,
    /// A mode from a newer version, kept as it is. Claude suggests, which changes nothing by itself.
    #[serde(untagged)]
    Other(String),
}

/// The size of a frame, in pixels. Scenes are laid out at this size, and an export can be larger or
/// smaller.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Size {
    pub width: u32,
    pub height: u32,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Default for Size {
    fn default() -> Self {
        Self::new(1920, 1080)
    }
}

impl Size {
    /// The shapes a clip is offered in, with their width and height.
    pub const SHAPES: [(&str, u32, u32); 4] =
        [("16:9", 1920, 1080), ("9:16", 1080, 1920), ("1:1", 1080, 1080), ("4:5", 1080, 1350)];

    pub fn new(width: u32, height: u32) -> Self {
        Self { width, height, extra: Extra::new() }
    }

    pub fn of_shape(shape: &str) -> Option<Self> {
        let found = Self::SHAPES.into_iter().find(|(name, ..)| *name == shape);
        found.map(|(_, width, height)| Self::new(width, height))
    }
}

/// One scene, which is also its card on the storyboard. One without a TSX file is not built yet.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    pub id: String,
    pub name: String,
    /// How long it plays, to the millisecond.
    #[serde(serialize_with = "seconds")]
    pub seconds: f64,
    /// The words of its card: what the scene says.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub words: String,
    /// The picture of its card, in a line.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub picture: String,
    /// Left out when the clip plays and in exports.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

/// One sound. What it is made of depends on its kind and is read by the audio renderer, so those
/// fields are kept as they are.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cue {
    pub id: String,
    /// `music`, `effect`, `narration` or `media`.
    pub kind: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub muted: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

/// Seconds to the millisecond. A number too large to round stays as it is.
fn to_millis(seconds: f64) -> f64 {
    let short = (seconds * 1000.0).round() / 1000.0;
    if short.is_finite() { short } else { seconds }
}

/// Seconds to the millisecond, without a decimal point when they are whole.
fn seconds<S: Serializer>(n: &f64, s: S) -> Result<S::Ok, S::Error> {
    let n = to_millis(*n);
    if n.fract() == 0.0 && n.abs() < 1e15 { s.serialize_i64(n as i64) } else { s.serialize_f64(n) }
}

fn seconds_some<S: Serializer>(n: &Option<f64>, s: S) -> Result<S::Ok, S::Error> {
    match n {
        Some(n) => seconds(n, s),
        None => s.serialize_none(),
    }
}

/// Why a file could not be read. Each reads on from the file's name.
#[derive(Debug, thiserror::Error)]
pub enum ReadError {
    #[error("is not valid: {0}")]
    Broken(String),
    #[error("was made by a newer motion-canvas (version {0}). Update the plugin to open it")]
    Newer(u64),
}

/// The parsed JSON of a file with a `version`, unless a newer plugin wrote it.
pub fn read_versioned(bytes: &[u8], known: u32) -> Result<Value, ReadError> {
    let json: Value =
        serde_json::from_slice(bytes).map_err(|e| ReadError::Broken(e.to_string()))?;
    match json["version"].as_u64() {
        Some(0) | None => Err(ReadError::Broken("it has no `version`".into())),
        Some(version) if version > known.into() => Err(ReadError::Newer(version)),
        Some(_) => Ok(json),
    }
}

/// Whether `id` can name a file and key the live document on any system.
pub fn is_plain_id(id: &str) -> bool {
    let plain = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    (1..=64).contains(&id.len())
        && id.bytes().all(|b| plain(b) || b == b'-')
        && id.bytes().next().is_some_and(plain)
}

impl Clip {
    pub fn new(title: &str) -> Self {
        Self {
            version: VERSION,
            title: title.into(),
            claim: String::new(),
            brief: Brief::default(),
            kit: default_kit(),
            theme: Theme::default(),
            size: Size::default(),
            fps: default_fps(),
            mode: EditMode::default(),
            touched: false,
            scenes: Vec::new(),
            audio: Vec::new(),
            extra: Extra::new(),
        }
    }

    /// Read `clip.json`.
    pub fn read(bytes: &[u8]) -> Result<Self, ReadError> {
        Self::from_json(read_versioned(bytes, VERSION)?)
    }

    pub fn from_json(json: Value) -> Result<Self, ReadError> {
        let mut clip: Self =
            serde_json::from_value(json).map_err(|e| ReadError::Broken(e.to_string()))?;
        // As they are written, so a clip reads back as the same clip.
        let lengths = clip.scenes.iter_mut().map(|scene| &mut scene.seconds);
        lengths.chain(&mut clip.brief.seconds).for_each(|seconds| *seconds = to_millis(*seconds));
        clip.check_ids()?;
        Ok(clip)
    }

    /// `clip.json` as it is written: two spaces, one field a line, a newline at the end.
    pub fn to_file(&self) -> Vec<u8> {
        let mut out = serde_json::to_vec_pretty(self).expect("a clip is always JSON");
        out.push(b'\n');
        out
    }

    pub fn scene(&self, id: &str) -> Option<&Scene> {
        self.scenes.iter().find(|scene| scene.id == id)
    }

    /// Ids name files and key the live document, so a repeated or unusable one is refused.
    fn check_ids(&self) -> Result<(), ReadError> {
        let scenes: Vec<_> = self.scenes.iter().map(|s| &s.id).collect();
        let cues: Vec<_> = self.audio.iter().map(|c| &c.id).collect();
        for (what, ids) in [("scene", scenes), ("audio cue", cues)] {
            let mut seen = HashSet::new();
            for id in ids {
                if !is_plain_id(id) {
                    return Err(ReadError::Broken(format!(
                        "the {what} id `{id}` must be 1 to 64 lowercase letters, digits and hyphens, starting with a letter or digit"
                    )));
                }
                if !seen.insert(id) {
                    return Err(ReadError::Broken(format!("two {what}s have the id `{id}`")));
                }
            }
        }
        Ok(())
    }

    /// What is wrong but does not stop the clip from opening, as plain sentences.
    pub fn problems(&self) -> Vec<String> {
        let mut out = Vec::new();
        let Size { width, height, .. } = self.size;
        if !SIDE.contains(&width) || !SIDE.contains(&height) {
            out.push(format!(
                "The frame is {width} by {height}; each side must be between {} and {} pixels.",
                SIDE.start(),
                SIDE.end()
            ));
        } else if width % 2 == 1 || height % 2 == 1 {
            // H.264 in its common form cannot hold an odd side.
            out.push(format!(
                "The frame is {width} by {height}; use even sides, which every video format can hold."
            ));
        }
        if !FPS.contains(&self.fps) {
            out.push(format!(
                "`fps` is {}; it must be between {} and {}.",
                self.fps,
                FPS.start(),
                FPS.end()
            ));
        }
        for scene in &self.scenes {
            let (id, seconds) = (&scene.id, scene.seconds);
            if !(seconds > 0.0 && seconds <= LONGEST) {
                out.push(format!(
                    "Scene `{id}` is {seconds} seconds long; it must be longer than 0 and at most {LONGEST}."
                ));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn what_this_version_does_not_know_is_kept() {
        let json = json!({
            "version": 1,
            "title": "T",
            "theme": "sepia",
            "scenes": [{ "id": "a", "name": "A", "seconds": 4.5, "transition": { "preset": "fade" } }],
            "audio": [{ "id": "bed", "kind": "music", "tempo": 90 }],
            "size": { "width": 1920, "height": 1080, "safe": 40 },
            "later": [1, 2.5],
        });
        let clip = Clip::read(json.to_string().as_bytes()).unwrap();
        assert_eq!((clip.kit.as_str(), clip.fps, clip.size.width), ("starter", 30, 1920));
        let written: Value = serde_json::from_slice(&clip.to_file()).unwrap();
        for (key, value) in json.as_object().unwrap() {
            assert_eq!(&written[key], value, "{key}");
        }
        assert_eq!(Clip::read(&clip.to_file()).unwrap(), clip);
    }

    #[test]
    fn lengths_go_to_the_millisecond() {
        let scene = json!({ "id": "a", "name": "A", "seconds": 1.00049 });
        let json =
            json!({ "version": 1, "title": "T", "brief": { "seconds": 40.0 }, "scenes": [scene] });
        let clip = Clip::from_json(json).unwrap();
        assert_eq!(clip.scenes[0].seconds, 1.0);
        let text = String::from_utf8(clip.to_file()).unwrap();
        assert!(text.contains("\"seconds\": 40\n") && text.contains("\"seconds\": 1\n"), "{text}");
        assert_eq!(Clip::read(text.as_bytes()).unwrap(), clip);
    }

    #[test]
    fn a_file_that_would_lose_work_is_refused() {
        let read = |json: Value| Clip::read(json.to_string().as_bytes()).unwrap_err().to_string();
        let scene = |id: &str| json!({ "id": id, "name": "A", "seconds": 1 });
        let with = |scenes: Vec<Value>| json!({ "version": 1, "title": "T", "scenes": scenes });
        assert!(read(json!({ "version": 2 })).contains("newer motion-canvas (version 2)"));
        assert!(read(json!({ "title": "T", "scenes": [] })).contains("no `version`"));
        assert!(read(with(vec![scene("a"), scene("a")])).contains("two scenes have the id `a`"));
        for id in ["", "../a", "A", "-a", "a/b", &"a".repeat(65)] {
            assert!(read(with(vec![scene(id)])).contains("must be 1 to 64"), "{id}");
        }
        assert!(read(json!({ "version": 1, "title": "T" })).contains("missing field `scenes`"));
    }

    #[test]
    fn problems_are_said_in_sentences() {
        let mut clip = Clip::new("T");
        assert_eq!(clip.problems(), Vec::<String>::new());
        clip.size = Size::new(1081, 1080);
        clip.fps = 0;
        for (id, seconds) in [("a", 0.0), ("b", 4000.0), ("c", 2.123)] {
            clip.scenes.push(Scene {
                id: id.into(),
                name: id.into(),
                seconds,
                words: String::new(),
                picture: String::new(),
                hidden: false,
                extra: Extra::new(),
            });
        }
        let problems = clip.problems();
        assert_eq!(problems.len(), 4, "{problems:?}");
        assert!(problems[0].contains("use even sides"));
        assert!(problems[1].starts_with("`fps` is 0"));
        assert!(problems[2].starts_with("Scene `a` is 0 seconds long"));
        assert!(problems[3].starts_with("Scene `b` is 4000 seconds"));
    }
}
