use serde::{Deserialize, Serialize};

use crate::Extra;

/// The folder in a clip's folder that has its published versions, each in a folder of its own.
pub const PUBLISHED: &str = "published";

/// The file that describes a version, in its folder.
pub const VERSION_FILE: &str = "clip.v1.json";

/// What [`Version::format`] says.
pub const FORMAT: &str = "clip.v1";

/// The word for the sound in [`Version::lacks`].
pub const SOUND: &str = "sound";

/// One published version of a clip: a video with all that a doc, a deck or a design needs to show it.
/// It never changes once it is there.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub format: String,
    /// 1 for the first, and one more for each after it.
    pub version: u32,
    pub title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub claim: String,
    /// When it was published, as `2026-05-04T10:20:30Z`.
    pub published: String,
    /// Names what it was made from. A clip that gives the same has not changed since.
    pub made_from: String,
    pub seconds: f64,
    pub fps: u32,
    pub width: u32,
    pub height: u32,
    pub sound: bool,
    /// What the machine could not write: the media type of a video, or [`SOUND`] when the clip has sound.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lacks: Vec<String>,
    /// The same video in each format, the one that most programs play first.
    pub video: Vec<PublishedFile>,
    pub poster: PublishedFile,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub captions: Vec<Captions>,
    pub transcript: PublishedFile,
    /// The scenes that play, with when each starts.
    pub scenes: Vec<Chapter>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// A file of a version, in its folder.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PublishedFile {
    pub file: String,
    /// Its media type.
    #[serde(rename = "type")]
    pub media_type: String,
    pub bytes: u64,
}

/// Captions in one language, as WebVTT.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Captions {
    pub language: String,
    /// The language's name, in that language.
    pub label: String,
    #[serde(flatten)]
    pub file: PublishedFile,
}

/// A scene in a version.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Chapter {
    pub id: String,
    pub name: String,
    pub at: f64,
}

impl Version {
    /// Every file it has beside [`VERSION_FILE`].
    pub fn files(&self) -> impl Iterator<Item = &PublishedFile> {
        let captions = self.captions.iter().map(|captions| &captions.file);
        self.video.iter().chain([&self.poster]).chain(captions).chain([&self.transcript])
    }
}

/// What a version is called in links and by the other canvases: `v3`. It is also its folder's name.
pub fn version_name(version: u32) -> String {
    format!("v{version}")
}

/// The number in a version's name.
pub fn version_number(name: &str) -> Option<u32> {
    let number = name.strip_prefix('v')?.parse().ok()?;
    (number > 0 && version_name(number) == name).then_some(number)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_has_one_name() {
        assert_eq!(version_number(&version_name(12)), Some(12));
        for other in ["v0", "v", "3", "v03", "v+3", "v3 ", "V3", "../v3", "v99999999999"] {
            assert_eq!(version_number(other), None, "{other}");
        }
    }
}
