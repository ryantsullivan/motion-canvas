//! What Claude is doing in a clip, for its pages to show: a line for the status bar, and the scene and
//! elements it is about. It is shared as the engine's own awareness state, and taken away a while
//! after Claude's last tool, since nothing says when Claude is done.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use canvas_engine::ai::AI;
use canvas_engine::docs::LiveDoc;
use serde::Serialize;
use serde_json::json;

use crate::history::CLAUDE;

/// How long it stays after a tool. Long enough for Claude to think between two, and shorter than the
/// 30 seconds after which a page drops a state that is not renewed.
const LINGER: Duration = Duration::from_secs(20);

/// The most characters of a scene's name in a status, and the most elements marked at once. When more
/// changed, it is the scene that did.
const NAME: usize = 40;
const MARKED: usize = 12;

/// What a page is told.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Work {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scene: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub elements: Vec<String>,
    /// Whether it is done, and `scene` and `elements` are what it changed.
    pub changed: bool,
}

impl Work {
    pub fn on_clip(status: impl Into<String>) -> Self {
        Self { status: status.into(), ..Self::default() }
    }

    /// `doing` a scene, such as "Editing".
    pub fn on_scene(doing: &str, id: &str, name: &str) -> Self {
        let short: String = name.chars().take(NAME).collect();
        let name =
            if short.len() < name.len() { format!("{}…", short.trim_end()) } else { short };
        Self { status: format!("{doing} {name}"), scene: Some(id.into()), ..Self::default() }
    }

    /// The same work once it is done, with the elements it changed.
    pub fn done(self, mut elements: Vec<String>) -> Self {
        if elements.len() > MARKED {
            elements.clear();
        }
        // It stays a while, so it says what is true by then.
        let status = match self.status.strip_prefix("Editing ") {
            Some(name) => format!("Edited {name}"),
            None => self.status,
        };
        Self { status, elements, changed: true, ..self }
    }
}

/// Which clips show Claude at work, each with the number of the last thing said there.
#[derive(Clone, Default)]
pub struct Presence(Arc<Mutex<(u64, BTreeMap<String, u64>)>>);

impl Presence {
    /// Show `work` on the pages of a clip, and take it away when nothing follows.
    pub fn show(&self, live: &Arc<LiveDoc>, work: &Work) {
        let mut state = json!(work);
        state["user"] = json!({ "name": AI, "kind": CLAUDE });
        let mine = {
            let mut said = self.0.lock().unwrap();
            said.0 += 1;
            let mine = said.0;
            // So that a page can tell a second change from the first one told twice.
            state["turn"] = json!(mine);
            said.1.insert(live.key.clone(), mine);
            // Only pages have a use for it, so failing to say it is no matter.
            let _ = live.awareness().set_local_state(state);
            mine
        };
        // It counts from now, however late the task gets to run.
        let over = tokio::time::Instant::now() + LINGER;
        // The document may close in the meantime.
        let (all, key, live) = (self.0.clone(), live.key.clone(), Arc::downgrade(live));
        tokio::spawn(async move {
            tokio::time::sleep_until(over).await;
            let mut said = all.lock().unwrap();
            if said.1.get(&key) == Some(&mine) {
                said.1.remove(&key);
                if let Some(live) = live.upgrade() {
                    live.awareness().clean_local_state();
                }
            }
        });
    }
}
