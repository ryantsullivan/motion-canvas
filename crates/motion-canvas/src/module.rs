//! The engine's view of clip folders.

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use canvas_engine::docs::{LiveDoc, is_project_path};
use canvas_engine::embed::{EmbedOption, EmbedRequest, EmbedView};
use canvas_engine::{
    Engine, Files, Module, Persist, ToolError, ToolOutput, ToolSpec, axum, doc_key,
};
use canvas_motion::Renderer;
use clip_model::MANIFEST;
use serde_json::Value;

use crate::film::Films;
use crate::kit::Kits;
use crate::media::Media;
use crate::presence::Presence;
use crate::publish::Publisher;
use crate::sound::Sounds;
use crate::speech::Speech;
use crate::store::{ClipStore, inside};
use crate::{routes, tools};

pub const KIND: &str = "motion";

/// A handle: copies share everything.
#[derive(Clone)]
pub struct MotionModule {
    pub(crate) root: PathBuf,
    pub(crate) store: Arc<ClipStore>,
    pub(crate) kits: Arc<Kits>,
    pub(crate) presence: Presence,
    /// The requests that a tool has given to Claude, by what they say.
    pub(crate) films: Arc<Films>,
    pub(crate) media: Arc<Media>,
    pub(crate) sounds: Arc<Sounds>,
    pub(crate) speech: Arc<Speech>,
    pub(crate) publisher: Arc<Publisher>,
    pub(crate) renderer: Renderer,
}

impl MotionModule {
    pub fn new(root: PathBuf, kits: Kits) -> Self {
        Self {
            store: Arc::new(ClipStore::new(root.clone())),
            root,
            kits: Arc::new(kits),
            presence: Presence::default(),
            films: Arc::default(),
            media: Arc::default(),
            sounds: Arc::default(),
            speech: Arc::new(Speech::from_env()),
            publisher: Arc::default(),
            renderer: Renderer::default(),
        }
    }

    /// Keep what a person asks of Claude on a page in `state_dir`, so that the hooks can wake it.
    pub fn waking_from(mut self, state_dir: PathBuf) -> Self {
        self.store = Arc::new(ClipStore::new(self.root.clone()).post_in(state_dir));
        self
    }

    /// Draw frames with another program than the running one, which has to call
    /// `canvas_motion::run_if_child` as the first thing it does.
    pub fn draw_with(mut self, program: PathBuf) -> Self {
        self.renderer.program = program;
        self
    }

    /// Look for the speech models in another folder than this machine's own.
    pub fn models_in(mut self, folder: PathBuf) -> Self {
        self.speech = Arc::new(Speech::new(Some(folder)));
        self
    }

    pub fn store(&self) -> &ClipStore {
        &self.store
    }

    /// Open a clip that is there.
    pub(crate) async fn open(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<Arc<LiveDoc>, ToolError> {
        // One that is open stays so while its clip.json is gone for a moment.
        if let Some(live) = engine.docs.get(&doc_key(KIND, path)) {
            // What was written a moment ago may not have been noticed yet, and the watcher does not
            // follow a folder that was deleted and made again.
            let (store, at, doc) = (self.store.clone(), path.to_string(), live.doc().clone());
            let merge = move || store.merge_from_disk(&at, &doc, &[]);
            let merged = tokio::task::spawn_blocking(merge).await;
            merged.map_err(|e| ToolError::new(e.to_string()))??;
            return Ok(live);
        }
        if !holds_clip(&self.root, path) {
            return Err(ToolError::new(format!(
                "There is no clip at `{path}`. list_clips names the clips in the project, and new_clip makes one."
            )));
        }
        Ok(engine.docs.open(&doc_key(KIND, path)).await?)
    }
}

/// The path of a file or folder in the project, written with `/` on every system.
pub(crate) fn project_path(root: &Path, file: &Path) -> Option<String> {
    let parts: Option<Vec<_>> = file.strip_prefix(root).ok()?.iter().map(|p| p.to_str()).collect();
    Some(parts?.join("/"))
}

/// Why a new clip cannot be at `path`, as far as its name goes. The engine refuses the same names, but
/// only once the folder is there. Windows also finds a folder by its name in other upper and lower
/// case, and a clip must not get a second name that way.
pub(crate) fn name_problem(root: &Path, path: &str) -> Option<String> {
    if let Some(why) = canvas_engine::os::name_problem(path) {
        return Some(format!("The clip cannot be at `{path}`: {why}."));
    }
    canvas_engine::os::spelled_otherwise(root, path).map(|real| {
        format!("Windows takes `{path}` for `{real}`, which is there already. Use that spelling.")
    })
}

/// Whether a folder holds a clip and is really inside the project, links followed.
pub(crate) fn holds_clip(root: &Path, path: &str) -> bool {
    let file = root.join(path).join(MANIFEST);
    is_project_path(path) && file.is_file() && inside(root, &file)
}

/// One spelling of a clip's folder given by Claude or another canvas (`./clips//intro/` is
/// `clips/intro`), so a clip never opens twice under two keys.
pub(crate) fn clip_path(given: &str) -> Result<String, ToolError> {
    let parts: Vec<_> = Path::new(given)
        .components()
        .filter_map(|c| match c {
            Component::Normal(p) => p.to_str(),
            _ => None,
        })
        .collect();
    // The file itself is as good a name as its folder.
    let parts = match parts.split_last() {
        Some((&MANIFEST, folder)) => folder,
        _ => &parts[..],
    };
    if !is_project_path(given) || parts.is_empty() || parts.iter().any(|p| p.starts_with('.')) {
        return Err(ToolError::new(format!(
            "`{given}` must be a folder inside the project, such as `clips/onboarding`."
        )));
    }
    Ok(parts.join("/"))
}

#[canvas_engine::async_trait]
impl Module for MotionModule {
    fn kind(&self) -> &'static str {
        KIND
    }

    fn owns(&self, path: &str) -> bool {
        // Only the plain spelling, so two pages never open one clip as two documents.
        clip_path(path).is_ok_and(|plain| plain == path) && holds_clip(&self.root, path)
    }

    fn persist(&self) -> Arc<dyn Persist> {
        self.store.clone()
    }

    fn files(&self) -> Option<&dyn Files> {
        Some(self)
    }

    fn tools(&self) -> Vec<ToolSpec> {
        tools::specs()
    }

    async fn call(
        &self,
        engine: &Arc<Engine>,
        name: &str,
        args: Value,
    ) -> Result<ToolOutput, ToolError> {
        self.answer(engine, name, &args).await
    }

    /// A published version of a clip. The host pins the version that it is given.
    async fn embed(
        &self,
        engine: &Arc<Engine>,
        request: &EmbedRequest,
    ) -> Result<EmbedView, ToolError> {
        self.embedded(engine, request).await
    }

    async fn embed_views(
        &self,
        _engine: &Arc<Engine>,
        src: &str,
    ) -> Result<Vec<EmbedOption>, ToolError> {
        self.embeddable(src).await
    }

    fn routes(&self, engine: Arc<Engine>) -> axum::Router {
        routes::router(self.clone(), engine)
    }

    /// Give up what is still being made, or the engine would stay until it is done.
    async fn stop(&self, _engine: &Arc<Engine>) {
        while self.films.halt() | self.publisher.halt() | self.speech.halt() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
}
