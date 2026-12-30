//! What the review of a clip adds to its folder: what a comment thread is about, and the changes that
//! Claude suggests.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Extra, ReadError, read_versioned};

/// The newest version of a suggestion's file this code reads and writes.
pub const SUGGESTION_VERSION: u32 = 1;

/// What a thread in `comments/` is about: a scene, a time range in it, and elements of it. About the
/// whole clip when it names no scene.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Anchor {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scene: Option<String>,
    /// Seconds from the start of the scene. The whole scene when missing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<f64>,
    /// The elements' ids, the main one first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub elements: Vec<String>,
    /// When the main element started to move as the range was chosen. The range moves with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub moved_at: Option<f64>,
    /// The words of the element at the time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quote: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Anchor {
    /// The range now that the main element starts to move at `start`, in a scene of this many seconds.
    pub fn range(&self, start: Option<f64>, seconds: f64) -> Option<(f64, f64)> {
        let from = self.from?;
        let shift = start.zip(self.moved_at).map_or(0.0, |(now, then)| now - then);
        let round = |s: f64| ((s + shift).clamp(0.0, seconds.max(0.0)) * 1000.0).round() / 1000.0;
        let (from, to) = (round(from), round(self.to.unwrap_or(from)));
        Some((from, to.max(from)))
    }
}

/// `suggestions/<id>.json`: a change of the clip that waits for the person to take it or not. It stands
/// alone: it says what differs from the clip as it is, and not from other suggestions.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    pub version: u32,
    /// Why, in a sentence.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub reason: String,
    /// RFC 3339, in UTC.
    pub created_at: String,
    /// The same for suggestions that belong together.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub batch: Option<String>,
    /// The comment thread it answers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread: Option<String>,
    pub changes: Vec<Change>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// One thing of the live clip that a suggestion changes, by the map and the key it has there.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Change {
    #[serde(rename = "in")]
    pub map: String,
    pub key: String,
    /// What was there when it was suggested: a value, or the text of a file. Missing when nothing was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before: Option<Value>,
    /// What is there with it. Missing when it takes the thing away.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<Value>,
}

impl Suggestion {
    pub fn read(bytes: &[u8]) -> Result<Self, ReadError> {
        serde_json::from_value(read_versioned(bytes, SUGGESTION_VERSION)?)
            .map_err(|e| ReadError::Broken(e.to_string()))
    }

    pub fn to_file(&self) -> Vec<u8> {
        let mut out = serde_json::to_vec_pretty(self).expect("a suggestion is always JSON");
        out.push(b'\n');
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_range_follows_its_element_and_stays_in_the_scene() {
        let of = |json: Value| serde_json::from_value::<Anchor>(json).unwrap();
        let anchor = of(serde_json::json!({ "scene": "a", "from": 1, "to": 2.5, "movedAt": 0.5 }));
        assert_eq!(anchor.range(Some(0.5), 5.0), Some((1.0, 2.5)));
        assert_eq!(anchor.range(Some(1.7), 5.0), Some((2.2, 3.7)));
        assert_eq!(anchor.range(Some(4.0), 5.0), Some((4.5, 5.0)));
        assert_eq!(anchor.range(None, 5.0), Some((1.0, 2.5)), "its element moves no more");
        assert_eq!(of(serde_json::json!({ "scene": "a" })).range(Some(1.0), 5.0), None);
        assert_eq!(of(serde_json::json!({ "from": 2 })).range(None, 5.0), Some((2.0, 2.0)));
    }
}
