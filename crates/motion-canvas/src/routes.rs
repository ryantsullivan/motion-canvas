//! What the canvas page asks over HTTP, under `/api/motion` and behind the engine's token, Host and
//! Origin checks. `docs/ARCHITECTURE.md` lists the routes.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use canvas_engine::axum::body::{Body, Bytes};
use canvas_engine::axum::extract::{DefaultBodyLimit, Query, State};
use canvas_engine::axum::http::{HeaderMap, HeaderName, StatusCode, header};
use canvas_engine::axum::response::{IntoResponse, Response};
use canvas_engine::axum::routing::{get, post};
use canvas_engine::axum::{Json, Router};
use canvas_engine::yrs::updates::decoder::Decode;
use canvas_engine::yrs::{Transact, Update};
use canvas_engine::{Engine, ToolError, doc_key};
use clip_model::{Clip, PUBLISHED, version_number};
use clip_speech::models;
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, SeekFrom};

use crate::captions::{self, Show};
use crate::check::{Checked, Finding};
use crate::code;
use crate::data::{self, Files};
use crate::deck;
use crate::export::{Job, Order, film_file};
use crate::files;
use crate::footage;
use crate::history::{Author, History, PERSON};
use crate::live::Contents;
use crate::media::{HEAVIEST, Preview, plain_name, too_heavy};
use crate::module::{KIND, MotionModule, clip_path, holds_clip};
use crate::pictures;
use crate::publish::{Publishing, read_version};
use crate::rows::{self, Change};
use crate::scene::{media_path, picture_type, read_picture};
use crate::sheets;
use crate::sound::keep_take;
use crate::speech::{self, Asked};
use crate::suggest;
use crate::templates;
use crate::timeline::Timeline;
use crate::tools::{blocking, fresh_id, list_for_page};

/// The policy of the preview's frame. It runs the scenes' code, so it gets an origin of its own and
/// can load nothing: the page hands it the code, the kit and the pictures.
const FRAME_CSP: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

/// The policy of a file, for when one that can hold a script (an SVG) is opened by itself.
const FILE_CSP: &str = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

/// The most that a page sends with the rows of a scene in it. Each file has at most 1 MB.
const ROWS: usize = 64 << 20;
/// The largest recording that is taken, in bytes: 20 minutes, the most that is read, as a plain WAV file.
const LARGEST_TAKE: usize = 256 << 20;
/// The most of a published file in one answer to a player, in bytes.
const LARGEST_PART: u64 = 4 << 20;

#[derive(Clone)]
struct Served {
    engine: Arc<Engine>,
    module: MotionModule,
}

pub fn router(module: MotionModule, engine: Arc<Engine>) -> Router {
    Router::new()
        .route("/frame", get(frame))
        .route("/clips", get(clips).post(new_clip))
        .route("/kit", get(kit))
        .route("/templates", get(templates))
        .route("/templates/card", get(template_card))
        .route("/compile", post(compile).layer(DefaultBodyLimit::max(ROWS)))
        .route("/edit", post(edit))
        .route("/left", post(keep_left))
        .route("/copy", post(copy))
        .route("/media", get(media).post(add_media))
        .route("/media/all", get(all_media))
        .route("/film", get(film))
        .route("/captions/read", post(read_captions))
        .route("/captions/file", get(captions_file))
        .route("/rows", post(read_rows).layer(DefaultBodyLimit::max(ROWS)))
        .route("/findings", get(findings))
        .route("/card", get(card))
        .route("/sound", post(sound).layer(DefaultBodyLimit::max(ROWS)))
        .route("/sound/file", get(sound_file))
        .route("/take", post(take).layer(DefaultBodyLimit::max(LARGEST_TAKE)))
        .route("/speech", get(speech_state))
        .route("/speech/model", post(fetch_model).put(take_model).delete(remove_model))
        .route("/speech/listen", post(listen))
        .route("/speech/speak", post(speak))
        .route("/speech/task", get(speech_task))
        .route("/speech/stop", post(stop_speech))
        .route("/export", get(export_state).post(export))
        .route("/export/cost", post(export_cost))
        .route("/export/check", post(export_check))
        .route("/export/stop", post(stop_export))
        .route("/export/file", get(export_file))
        .route("/publish", get(publishing).post(publish))
        .route("/publish/stop", post(stop_publishing))
        .route("/published", get(published))
        .route("/published/file", get(published_file))
        .route("/decks", get(decks).post(import_deck))
        .route("/history", get(history))
        .route("/unsaved", get(unsaved).post(save_over))
        .route("/undo", post(undo))
        .route("/redo", post(redo))
        .route("/suggestions", get(suggestions).post(resolve_suggestions))
        .route("/questions", get(questions))
        .route("/me", get(me))
        .with_state(Served { engine, module })
}

/// The clip a request is about, by its folder.
#[derive(Deserialize)]
struct Which {
    path: String,
}

/// A request that could not be done, as `{ "message": … }`.
struct Failed(StatusCode, Value);

impl Failed {
    fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self(status, json!({ "message": message.into() }))
    }

    fn missing(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, message)
    }
}

impl IntoResponse for Failed {
    fn into_response(self) -> Response {
        (self.0, Json(self.1)).into_response()
    }
}

impl From<ToolError> for Failed {
    fn from(e: ToolError) -> Self {
        Self::missing(e.0)
    }
}

impl Served {
    async fn history(&self, which: &Which) -> Result<Arc<History>, Failed> {
        let live = self.module.open(&self.engine, &clip_path(&which.path)?).await?;
        let history = self.module.store.history(live.doc());
        history.ok_or_else(|| Failed::missing("This clip has no history."))
    }
}

impl Served {
    /// The folder of a clip that is there.
    async fn folder(&self, path: &str) -> Result<PathBuf, Failed> {
        let path = clip_path(path)?;
        let root = self.module.root.clone();
        let there = {
            let path = path.clone();
            blocking(move || holds_clip(&root, &path)).await?
        };
        let missing = || Failed::missing(format!("There is no clip at `{path}`."));
        there.then(|| self.module.root.join(&path)).ok_or_else(missing)
    }
}

/// How many steps can be taken back and done again.
async fn history(
    State(served): State<Served>,
    Query(which): Query<Which>,
) -> Result<Json<Value>, Failed> {
    Ok(Json(json!(served.history(&which).await?.depth())))
}

/// Why what was changed in the open clip is not in its files, or null when it is.
async fn unsaved(
    State(served): State<Served>,
    Query(which): Query<Which>,
) -> Result<Json<Value>, Failed> {
    let path = clip_path(&which.path)?;
    if !served.module.store.is_unsaved(&path) {
        return Ok(Json(Value::Null));
    }
    let root = served.module.root.clone();
    Ok(Json(json!(blocking(move || files::unkept(&root, &path)).await?)))
}

/// Save the open clip over a clip.json that is damaged. The answer names the file that keeps it.
async fn save_over(
    State(served): State<Served>,
    Json(which): Json<Which>,
) -> Result<Json<Value>, Failed> {
    let path = clip_path(&which.path)?;
    let live = served.module.open(&served.engine, &path).await?;
    let (store, doc) = (served.module.store.clone(), live.doc().clone());
    let at = path.clone();
    let kept = blocking(move || store.save_over(&at, &doc)).await?;
    let failed = |e| Failed::new(StatusCode::CONFLICT, format!("It is not saved: {e:#}."));
    let kept = kept.map_err(failed)?;
    served.engine.docs.flush(&doc_key(KIND, &path)).await.map_err(failed)?;
    Ok(Json(json!({ "kept": kept })))
}

#[derive(Deserialize)]
struct Undone {
    #[serde(flatten)]
    which: Which,
    /// Only if this one made it.
    by: Option<Author>,
}

/// Take back the latest step, whoever made it, and say whose it was. `taken` is null when there is
/// none.
async fn undo(
    State(served): State<Served>,
    Json(Undone { which, by }): Json<Undone>,
) -> Result<Json<Value>, Failed> {
    let history = served.history(&which).await?;
    let taken = by.map_or_else(|| history.undo(), |by| history.undo_by(by));
    Ok(Json(json!({ "taken": taken, "left": history.depth() })))
}

async fn redo(
    State(served): State<Served>,
    Json(which): Json<Which>,
) -> Result<Json<Value>, Failed> {
    let history = served.history(&which).await?;
    let taken = history.redo();
    Ok(Json(json!({ "taken": taken, "left": history.depth() })))
}

/// What each open suggestion makes of the clip as it is now.
async fn suggestions(
    State(served): State<Served>,
    Query(which): Query<Which>,
) -> Result<Json<Value>, Failed> {
    let live = served.module.open(&served.engine, &clip_path(&which.path)?).await?;
    let contents = served.module.store.contents(live.doc()).map_err(ToolError::from)?;
    Ok(Json(blocking(move || suggest::shown(&contents)).await?))
}

#[derive(Deserialize)]
struct Decided {
    path: String,
    ids: Vec<String>,
    accept: bool,
}

/// Accept suggestions or turn them down, as the person, in one step that can be undone.
async fn resolve_suggestions(
    State(served): State<Served>,
    Json(of): Json<Decided>,
) -> Result<Json<Value>, Failed> {
    let live = served.module.open(&served.engine, &clip_path(&of.path)?).await?;
    let doc = live.doc().clone();
    let done = blocking(move || suggest::resolve(&doc, PERSON, &of.ids, of.accept)).await?;
    Ok(Json(done?))
}

/// What the person is called in the project's git history, which is how they sign their comments.
async fn me(State(served): State<Served>) -> Result<Json<Value>, Failed> {
    let root = served.module.root.clone();
    let name = blocking(move || {
        let git =
            Command::new("git").args(["config", "user.name"]).current_dir(root).output().ok()?;
        let name = String::from_utf8(git.stdout).ok()?.trim().to_string();
        (!name.is_empty()).then_some(name)
    });
    Ok(Json(json!({ "name": name.await?.unwrap_or_else(|| "Someone".into()) })))
}

fn file(bytes: impl Into<Body>, kind: &'static str, policy: &'static str) -> Response {
    let headers = [
        (header::CONTENT_TYPE, kind),
        (header::CACHE_CONTROL, "no-store"),
        (HeaderName::from_static("x-content-type-options"), "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::CONTENT_SECURITY_POLICY, policy),
    ];
    (headers, bytes.into()).into_response()
}

async fn frame(State(served): State<Served>) -> Result<Response, Failed> {
    let missing = || Failed::missing("This build has no canvas page.");
    let web = served.engine.config.web_dir.clone().ok_or_else(missing)?;
    let html = tokio::fs::read(web.join("frame/frame.html")).await.map_err(|_| missing())?;
    Ok(file(html, "text/html; charset=utf-8", FRAME_CSP))
}

async fn clips(State(served): State<Served>) -> Result<Json<Value>, Failed> {
    let root = served.module.root.clone();
    Ok(Json(blocking(move || list_for_page(&root)).await?))
}

#[derive(Deserialize)]
struct NewClip {
    title: String,
    shape: Option<String>,
    template: Option<String>,
    /// An empty clip that it takes the place of. One that has something in it by now stays as it is.
    over: Option<String>,
}

/// The deck that a clip is made of.
#[derive(Deserialize)]
struct NewOfDeck {
    path: String,
    /// As for any new clip.
    over: Option<String>,
}

/// The clips that a new one can start from.
async fn templates(State(served): State<Served>) -> Result<Json<Value>, Failed> {
    let kits = served.module.kits.clone();
    Ok(Json(blocking(move || templates::list(&kits)).await?))
}

#[derive(Deserialize)]
struct TemplateCard {
    template: String,
    scene: String,
}

/// A small picture of a scene of a template, in the look that a new clip gets.
async fn template_card(
    State(served): State<Served>,
    Query(q): Query<TemplateCard>,
) -> Result<Response, Failed> {
    let png = served.module.template_card(&q.template, &q.scene).await?;
    Ok(file(png.to_vec(), "image/png", FILE_CSP))
}

/// Make a clip, empty or from a template, in a folder named after its title, and say where it is.
async fn new_clip(
    State(served): State<Served>,
    Json(new): Json<NewClip>,
) -> Result<Json<Value>, Failed> {
    let Served { engine, module } = &served;
    let root = module.root.clone();
    let title = new.title.trim().to_string();
    let (over, path) = match emptied(module, engine, new.over).await? {
        Some((path, was)) => (Some(was), path),
        None => {
            let title = title.clone();
            let taken = move |id: &str| root.join("clips").join(id).exists();
            (None, format!("clips/{}", blocking(move || fresh_id(&title, taken)).await?))
        }
    };
    let mut args = json!({ "path": path, "title": title });
    if let Some(shape) = new.shape {
        args["shape"] = json!(shape);
    }
    if let Some(template) = new.template {
        args["template"] = json!(template);
    }
    let made = module.make_clip(engine, &args, over).await;
    made.map_err(|e| Failed::new(StatusCode::UNPROCESSABLE_ENTITY, e.0))?;
    Ok(Json(json!({ "path": path, "doc": format!("{KIND}:{path}") })))
}

/// The clip at `path` and where it is, when it is there and has nothing in it.
async fn emptied(
    module: &MotionModule,
    engine: &Arc<Engine>,
    path: Option<String>,
) -> Result<Option<(String, Contents)>, Failed> {
    let Some(path) = path else { return Ok(None) };
    let path = clip_path(&path)?;
    let was = module.empty_clip(engine, &path).await;
    let was = was.map_err(|e| Failed::new(StatusCode::UNPROCESSABLE_ENTITY, e.0))?;
    Ok(was.map(|was| (path, was)))
}

/// The decks in the project that a clip can be made of.
async fn decks(State(served): State<Served>) -> Result<Json<Value>, Failed> {
    let root = served.module.root.clone();
    Ok(Json(blocking(move || deck::list(&root)).await?))
}

/// Make a clip of a deck, and say where it is and what is not in it.
async fn import_deck(
    State(served): State<Served>,
    Json(deck): Json<NewOfDeck>,
) -> Result<Json<Value>, Failed> {
    let Served { engine, module } = &served;
    let over = emptied(module, engine, deck.over).await?;
    let made = module.clip_of_deck(engine, &deck.path, None, over).await;
    let (path, notes) = made.map_err(|e| Failed::new(StatusCode::UNPROCESSABLE_ENTITY, e.0))?;
    Ok(Json(json!({ "path": path, "notes": notes })))
}

/// What the preview draws the clip's scenes with.
/// The look of a clip, or of what a suggestion makes of it.
#[derive(Deserialize)]
struct Look {
    path: String,
    suggestion: Option<String>,
}

async fn kit(State(served): State<Served>, Query(q): Query<Look>) -> Result<Json<Value>, Failed> {
    let path = clip_path(&q.path)?;
    let live = served.module.open(&served.engine, &path).await?;
    let mut contents = served.module.store.contents(live.doc()).map_err(ToolError::from)?;
    if let Some(suggestion) = &q.suggestion {
        contents = suggest::with(&contents, suggestion)?;
    }
    let (style, problems) = served.module.style_of(&contents).await?;
    let voice = served.module.voice_is_on(&contents.clip).await?;
    let (kits, id) = (served.module.kits.clone(), contents.clip.kit.clone());
    let (all, kit) = blocking(move || (kits.all(), kits.for_clip(&id).kit)).await?;
    let all: Vec<Value> =
        all.kits.iter().map(|kit| json!({ "id": kit.id, "label": kit.label })).collect();
    Ok(Json(json!({
        "module": style.module(),
        "fonts": style.font_css(),
        "letters": style.letters_css(),
        "paper": style.paper(),
        "font": style.sans(),
        "names": style.names(),
        "problems": problems,
        "voice": voice,
        "kits": all,
        "ownColors": crate::own_colors::fit(kit.as_ref()),
        "kitNames": crate::own_colors::of_the_kit(),
    })))
}

#[derive(Deserialize)]
struct Source {
    scene: String,
    source: String,
    /// The code that the page has the ids of elements from, when it is not this one.
    seen: Option<String>,
    /// The clip, for its diagrams.
    path: String,
    /// The rows that the page has, by their paths in the clip's folder.
    #[serde(default)]
    files: Files,
}

/// Compile a scene as a page has it. Code that cannot be drawn is an answer too: its `problem`.
async fn compile(
    State(served): State<Served>,
    Json(of): Json<Source>,
) -> Result<Json<Value>, Failed> {
    let root = served.module.root.clone();
    let folder = root.join(clip_path(&of.path)?);
    let compiled = blocking(move || {
        let compiled = code::compile(&of.scene, &of.source)?;
        if let Some(why) = code::unusable(&compiled) {
            return Err(why);
        }
        let imports: Vec<_> = compiled.imports.iter().filter_map(|i| i.from.as_deref()).collect();
        let modules = data::modules(&of.source, &imports, &of.files, &root, &folder)?;
        let ids = of.seen.map(|seen| code::follow(&of.scene, &seen, &of.source));
        Ok((compiled, modules, ids))
    });
    Ok(Json(match compiled.await? {
        Err(why) => json!({ "problem": why }),
        Ok((compiled, mut modules, ids)) => {
            // The page has the charts already.
            modules.remove(data::CHARTS);
            let from = compiled.imports.iter().filter_map(|import| import.from.as_deref());
            let pictures: Vec<_> = from.filter(|name| media_path(name).is_some()).collect();
            json!({ "code": compiled.code, "elements": compiled.elements, "pictures": pictures, "modules": modules, "ids": ids })
        }
    }))
}

/// A file of rows as a page has it, with what the person changes in it.
#[derive(Deserialize)]
struct RowsFile {
    file: String,
    text: String,
    #[serde(default)]
    changes: Vec<Change>,
}

/// Read rows for the page's grid, after the changes. The page writes the answer's `text` into the live
/// clip. `newer` is what a workbook publishes now, when the rows were copied from it before that.
async fn read_rows(
    State(served): State<Served>,
    Json(of): Json<RowsFile>,
) -> Result<Json<Value>, Failed> {
    let root = served.module.root.clone();
    let read = blocking(move || -> Result<Value, String> {
        let csv = of.file.ends_with(".csv");
        let mut text = of.text;
        for change in &of.changes {
            if !csv {
                return Err("Only the rows of a CSV file can be changed here.".into());
            }
            text = rows::change(&text, change)?;
        }
        let rows = rows::read(&of.file, &text).map_err(|why| format!("`{}` {why}.", of.file))?;
        let cells = match csv {
            true => rows::written(&text).split_off(1),
            false => {
                rows.cells.iter().map(|row| row.iter().map(rows::plain_text).collect()).collect()
            }
        };
        let mut out =
            json!({ "text": text, "columns": rows.columns, "cells": cells, "source": rows.source });
        match sheets::newer(&root, &rows) {
            Some(Ok(text)) => out["newer"] = json!(text),
            Some(Err(why)) => out["lost"] = json!(why),
            None => {}
        }
        Ok(out)
    });
    let read = read.await?;
    Ok(Json(read.map_err(|why| Failed::new(StatusCode::UNPROCESSABLE_ENTITY, why))?))
}

#[derive(Deserialize)]
struct Looks {
    path: String,
    /// Also what only shows once the scenes are drawn.
    #[serde(default)]
    drawn: bool,
}

/// What needs a look before the clip is shown.
async fn findings(
    State(served): State<Served>,
    Query(q): Query<Looks>,
) -> Result<Json<Vec<Finding>>, Failed> {
    let path = clip_path(&q.path)?;
    Ok(Json(served.module.findings(&served.engine, &path, q.drawn).await?))
}

#[derive(Deserialize)]
struct Edits {
    scene: String,
    source: String,
    edits: Vec<canvas_tsx::Edit>,
    /// The code that the ids are from, when it is not `source`.
    seen: Option<String>,
}

/// Edit a scene's code through its syntax tree. The page writes the answer into the live clip. That an edit
/// cannot be made is an answer too, `refused`, since nothing went wrong.
async fn edit(Json(of): Json<Edits>) -> Result<Json<Value>, Failed> {
    let edited = blocking(move || match &of.seen {
        Some(seen) => code::edit_since(&of.scene, seen, &of.source, of.edits),
        None => code::edit(&of.scene, &of.source, &of.edits),
    });
    let edited = edited.await?;
    match edited {
        Ok(edited) => Ok(Json(json!(edited))),
        Err(why) => {
            let suggest = match &why {
                canvas_tsx::EditError::Refused(why) => why.suggest,
                canvas_tsx::EditError::Broken(_) => true,
            };
            let said = json!({ "message": why.to_string(), "suggest": suggest });
            Ok(Json(json!({ "refused": said })))
        }
    }
}

/// What a page still had when it was left.
#[derive(Deserialize)]
struct Left {
    path: String,
    /// Changes that it had sent and nobody had confirmed, as a Yjs update in base64.
    update: Option<String>,
    #[serde(default)]
    words: Vec<Typed>,
}

/// Words that are in no code yet.
#[derive(Deserialize)]
struct Typed {
    scene: String,
    /// The code that the ids are from.
    seen: Option<String>,
    /// Or only its mark, where all of it is too long to send. Then the code has to be the same still.
    mark: Option<String>,
    edits: Vec<canvas_tsx::Edit>,
}

/// Tells one version of a scene's code from another, as `markOf` in the page does.
fn mark_of(code: &str) -> String {
    let hash = code
        .bytes()
        .fold(0x811c_9dc5_u32, |hash, byte| (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193));
    format!("{}-{hash:x}", code.len())
}

/// Put what a page still had when it was left into the clip, as the person's. Changes that did arrive are the same
/// ones, so they change nothing twice. The words come after them, since the page wrote them on top.
async fn keep_left(
    State(served): State<Served>,
    Json(of): Json<Left>,
) -> Result<Json<Value>, Failed> {
    let live = served.module.open(&served.engine, &clip_path(&of.path)?).await?;
    let doc = live.doc().clone();
    blocking(move || {
        let bad = || Failed::new(StatusCode::BAD_REQUEST, "These changes cannot be read.");
        let update = of.update.map(|update| {
            let bytes = STANDARD.decode(update).map_err(|_| bad())?;
            Update::decode_v1(&bytes).map_err(|_| bad())
        });
        let update = update.transpose()?;
        // Read and written in one transaction, so nothing that comes meanwhile is lost.
        let mut txn = doc.transact_mut_with(PERSON);
        if let Some(update) = update {
            txn.apply_update(update).map_err(|_| bad())?;
        }
        // Two texts of one scene are both from its code before either is written.
        let before = crate::live::read(&txn, None).map_err(ToolError::from)?.files;
        let mut problem = None;
        for Typed { scene, seen, mark, edits } in of.words {
            let from = crate::live::read(&txn, None).map_err(ToolError::from)?;
            let file = clip_model::code_file(&scene);
            let Some(source) = from.files.get(&file) else {
                problem = Some(Failed::missing("This scene is gone."));
                continue;
            };
            let same = || before.get(&file).filter(|code| mark == Some(mark_of(code)));
            let Some(seen) = seen.as_ref().or_else(same) else {
                problem = Some(ToolError::new("The code of this scene is another by now.").into());
                continue;
            };
            match code::edit_since(&scene, seen, source, edits) {
                Ok(edited) => {
                    let mut to = from.clone();
                    to.files.insert(file, edited.source);
                    crate::live::change(&mut txn, &from, &to);
                }
                Err(why) => problem = Some(ToolError::new(why.to_string()).into()),
            }
        }
        problem.map_or(Ok(Json(json!({}))), Err)
    })
    .await?
}

#[derive(Deserialize)]
struct Copying {
    /// The scene that the elements are from. It can be of another clip, or gone.
    scene: String,
    source: String,
    ids: Vec<String>,
    /// The code of the scene that they go to.
    into: String,
    /// Changes to the elements before they are taken, such as what puts a copy a little aside.
    #[serde(default)]
    aside: Vec<canvas_tsx::Edit>,
}

/// What to write into a scene to have elements of another there. The page makes the edits of it.
async fn copy(Json(of): Json<Copying>) -> Result<Json<Value>, Failed> {
    let copied = blocking(move || {
        // A copy in the same place is still a copy.
        let moved = code::edit(&of.scene, &of.source, &of.aside);
        let source = moved.map_or(of.source, |edited| edited.source);
        code::copy(&of.scene, &source, &of.ids, &of.into)
    })
    .await?;
    Ok(Json(match copied {
        Ok(copied) => json!(copied),
        Err(why) => json!({ "refused": { "message": why.to_string() } }),
    }))
}

#[derive(Deserialize)]
struct Media {
    path: String,
    /// As the scene imports it.
    src: String,
}

async fn media(State(served): State<Served>, Query(q): Query<Media>) -> Result<Response, Failed> {
    let path = clip_path(&q.path)?;
    let root = served.module.root.clone();
    let missing = || Failed::missing(format!("There is no picture `{}`.", q.src));
    let kind = picture_type(&q.src).ok_or_else(missing)?;
    let picture = media_path(&q.src).ok_or_else(missing)?.to_string();
    let read = blocking(move || {
        if !holds_clip(&root, &path) {
            return Err(format!("There is no clip at `{path}`."));
        }
        read_picture(&root, &root.join(&path), &picture)
    });
    Ok(file(read.await?.map_err(Failed::missing)?, kind, FILE_CSP))
}

/// Every video and picture that the clip has.
async fn all_media(
    State(served): State<Served>,
    Query(which): Query<Which>,
) -> Result<Json<Value>, Failed> {
    let folder = served.folder(&which.path).await?;
    let (media, root) = (served.module.media.clone(), served.module.root.clone());
    let all = blocking(move || {
        // The page asks again when something may work now that did not before.
        media.forget_problems();
        media.all(&root, &folder)
    });
    Ok(Json(json!({ "media": all.await? })))
}

#[derive(Deserialize)]
struct NewMedia {
    path: String,
    /// What the file was called where it came from.
    name: String,
}

/// Take in a file, which is the body, and say what it is in the clip.
async fn add_media(
    State(served): State<Served>,
    Query(new): Query<NewMedia>,
    body: Body,
) -> Result<Json<Value>, Failed> {
    let folder = served.folder(&new.path).await?;
    let no = |why: String| Failed::new(StatusCode::UNPROCESSABLE_ENTITY, why);
    let (media, root, name) = (served.module.media.clone(), served.module.root.clone(), new.name);
    // It goes again when the page leaves halfway, since then this stops here.
    let arriving = {
        let (media, root, folder) = (media.clone(), root.clone(), folder.clone());
        blocking(move || media.arriving(&root, &folder)).await?.map_err(no)?
    };
    let failed = |e: std::io::Error| no(format!("“{name}” could not be saved: {e}."));
    let mut file = tokio::fs::File::create(&arriving.file).await.map_err(failed)?;
    let mut body = body.into_data_stream();
    let mut bytes = 0;
    while let Some(part) = body.next().await {
        let part = part.map_err(|e| no(format!("“{name}” did not arrive whole: {e}.")))?;
        bytes += part.len() as u64;
        if bytes > HEAVIEST {
            return Err(no(too_heavy(&name)));
        }
        file.write_all(&part).await.map_err(failed)?;
    }
    file.flush().await.map_err(failed)?;
    // Windows gives no other name to a file that is open.
    drop(file.into_std().await);
    let taken = blocking(move || media.take(&root, &folder, &name, &arriving)).await?;
    Ok(Json(json!(taken.map_err(no)?)))
}

/// The preview's copy of a video, or how far it is.
async fn film(State(served): State<Served>, Query(q): Query<Media>) -> Result<Response, Failed> {
    let folder = served.folder(&q.path).await?;
    let (media, root) = (served.module.media.clone(), served.module.root.clone());
    let src = q.src.clone();
    let found = blocking(move || {
        let file = footage::film_file(&root, &folder, &src)?;
        Some(media.preview(&folder, &src, &file))
    });
    let missing = || Failed::missing(format!("There is no video `{}` in the clip.", q.src));
    match found.await?.ok_or_else(missing)? {
        Preview::Ready(copy) => {
            let bytes = tokio::fs::read(copy).await.map_err(|_| missing())?;
            Ok(file(bytes, "video/webm", FILE_CSP))
        }
        Preview::Making(done) => {
            Ok((StatusCode::ACCEPTED, Json(json!({ "done": done }))).into_response())
        }
        Preview::Failed(why) => Err(Failed::new(StatusCode::UNPROCESSABLE_ENTITY, why)),
    }
}

/// Captions from an SRT or WebVTT file, scene by scene. The page puts them into the live clip.
async fn read_captions(
    State(served): State<Served>,
    Query(q): Query<Which>,
    bytes: Bytes,
) -> Result<Json<Value>, Failed> {
    let live = served.module.open(&served.engine, &clip_path(&q.path)?).await?;
    let clip = served.module.store.contents(live.doc()).map_err(ToolError::from)?.clip;
    let read = captions::read(&bytes, &clip);
    let read = read.map_err(|why| Failed::new(StatusCode::UNPROCESSABLE_ENTITY, why))?;
    Ok(Json(json!({ "cues": read })))
}

#[derive(Deserialize)]
struct CaptionsFile {
    path: String,
    language: String,
    kind: Show,
}

/// The captions of a language as a file for other programs.
async fn captions_file(
    State(served): State<Served>,
    Query(q): Query<CaptionsFile>,
) -> Result<Response, Failed> {
    let live = served.module.open(&served.engine, &clip_path(&q.path)?).await?;
    let contents = served.module.store.contents(live.doc()).map_err(ToolError::from)?;
    let found = captions::chosen(&contents, Some(&q.language));
    let (_, found) = found.ok_or_else(|| Failed::missing("There are no such captions."))?;
    let text = captions::file(&found, &contents.clip, None, None, q.kind);
    let kind =
        if q.kind == Show::Vtt { "text/vtt; charset=utf-8" } else { "text/plain; charset=utf-8" };
    Ok(file(text.into_bytes(), kind, FILE_CSP))
}

#[derive(Deserialize)]
struct Card {
    path: String,
    scene: String,
    at: Option<f64>,
}

/// A small picture of a scene, as the video has it.
async fn card(State(served): State<Served>, Query(q): Query<Card>) -> Result<Response, Failed> {
    let path = clip_path(&q.path)?;
    Ok(match served.module.card(&served.engine, &path, &q.scene, q.at).await {
        Ok(png) => file(png.to_vec(), "image/png", FILE_CSP),
        // Its code does not work just now, or it was deleted meanwhile. The page says so where it
        // matters, and an error here would only fill the browser's console.
        Err(_) => StatusCode::NO_CONTENT.into_response(),
    })
}

#[derive(Deserialize)]
struct Sounding {
    path: String,
    /// `clip.json` as the page has it.
    clip: Value,
    /// The timelines by scene.
    timelines: BTreeMap<String, Timeline>,
}

/// Mix the sound of a clip as a page has it, and say what to fetch it by. The page sends the clip, since
/// its last change may not be here yet.
async fn sound(
    State(served): State<Served>,
    Json(of): Json<Sounding>,
) -> Result<Json<Value>, Failed> {
    let path = clip_path(&of.path)?;
    let (root, sounds) = (served.module.root.clone(), served.module.sounds.clone());
    let media = served.module.media.clone();
    let mixed = blocking(move || {
        if !holds_clip(&root, &path) {
            return Err(format!("There is no clip at `{path}`."));
        }
        let clip = Clip::from_json(of.clip).map_err(|e| format!("The clip {e}."))?;
        let contents = Contents { timelines: of.timelines, ..Contents::bare(clip) };
        Ok(sounds.for_page(&contents, &media, &root, &root.join(&path)))
    });
    Ok(Json(mixed.await?.map_err(Failed::missing)?))
}

#[derive(Deserialize)]
struct WhichSound {
    key: String,
}

async fn sound_file(
    State(served): State<Served>,
    Query(q): Query<WhichSound>,
) -> Result<Response, Failed> {
    let mixed = served.module.sounds.mixed(&q.key);
    let wav = blocking(move || mixed?.track.as_ref().map(|track| track.to_wav())).await?;
    let wav = wav.ok_or_else(|| Failed::missing("This sound is not there any more."))?;
    Ok(file(wav, "audio/wav", FILE_CSP))
}

/// What a recording is kept as: the name of its file, without what a file name cannot have.
fn kind_of(name: &str) -> String {
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    plain_name(&stem.to_lowercase()).unwrap_or_else(|| "narration".into())
}

#[derive(Deserialize)]
struct Take {
    path: String,
    /// The name of the file, which says what kind it is.
    name: String,
}

/// Keep a recording with the clip. The page puts it on the timeline itself, as one step of the person's.
async fn take(
    State(served): State<Served>,
    Query(q): Query<Take>,
    bytes: Bytes,
) -> Result<Json<Value>, Failed> {
    let path = clip_path(&q.path)?;
    let root = served.module.root.clone();
    let kept = blocking(move || {
        if !holds_clip(&root, &path) {
            return Err(format!("There is no clip at `{path}`."));
        }
        let folder = root.join(&path);
        let (src, recording) = keep_take(&root, &folder, &kind_of(&q.name), &q.name, &bytes)?;
        // The file of an AI voice says so itself.
        let generated = speech::made(&folder.join(&src)).is_some();
        Ok(json!({ "src": src, "recording": recording, "generated": generated }))
    });
    let kept = kept.await?.map_err(|why| Failed::new(StatusCode::UNPROCESSABLE_ENTITY, why))?;
    Ok(Json(kept))
}

/// The models for speech, and whether an AI voice may speak in the clip.
async fn speech_state(
    State(served): State<Served>,
    Query(q): Query<Which>,
) -> Result<Json<Value>, Failed> {
    let path = clip_path(&q.path)?;
    Ok(Json(served.module.speech_state(&served.engine, &path).await?))
}

#[derive(Deserialize)]
struct WhichModel {
    model: String,
}

impl WhichModel {
    fn model(&self) -> Result<&'static models::Model, Failed> {
        let missing = || Failed::missing(format!("There is no model `{}`.", self.model));
        models::model(&self.model).ok_or_else(missing)
    }
}

/// Fetch a model from where its makers have it. The page asks this when the person has pressed the button
/// that says so.
async fn fetch_model(
    State(served): State<Served>,
    Json(which): Json<WhichModel>,
) -> Result<Json<Value>, Failed> {
    let (id, _) = served.module.speech.fetch(which.model()?);
    Ok(Json(json!({ "id": id })))
}

/// Take in a file of a model, which is the body, from a person whose machine cannot fetch it.
async fn take_model(State(served): State<Served>, body: Body) -> Result<Json<Value>, Failed> {
    let no = |why: String| Failed::new(StatusCode::UNPROCESSABLE_ENTITY, why);
    let failed = |e: std::io::Error| no(format!("The file could not be saved: {e}."));
    let (file, half) = tempfile::NamedTempFile::new().map_err(failed)?.into_parts();
    let mut file = tokio::fs::File::from_std(file);
    let largest = models::ALL.iter().flat_map(|model| model.files).map(|file| file.bytes).max();
    let mut left = largest.unwrap_or_default();
    let mut body = body.into_data_stream();
    while let Some(part) = body.next().await {
        let part = part.map_err(|e| no(format!("The file did not arrive whole: {e}.")))?;
        left = left
            .checked_sub(part.len() as u64)
            .ok_or_else(|| no("This is not one of the files that a model is made of.".into()))?;
        file.write_all(&part).await.map_err(failed)?;
    }
    file.flush().await.map_err(failed)?;
    drop(file.into_std().await);
    let speech = served.module.speech.clone();
    let taken = blocking(move || speech.take(&half)).await?;
    Ok(Json(taken.map_err(|e| no(speech::why(&e)))?))
}

async fn remove_model(
    State(served): State<Served>,
    Query(which): Query<WhichModel>,
) -> Result<Json<Value>, Failed> {
    let (speech, model) = (served.module.speech.clone(), which.model()?);
    let removed = blocking(move || speech.remove(model)).await?;
    let no = |e| Failed::new(StatusCode::UNPROCESSABLE_ENTITY, speech::why(&e));
    removed.map_err(no)?;
    Ok(Json(json!({})))
}

/// What to ask after a task by, or the model that it needs first.
fn asked(asked: Result<Asked, ToolError>) -> Result<Json<Value>, Failed> {
    match asked {
        Ok(Asked::Started(id, _)) => Ok(Json(json!({ "id": id }))),
        Ok(Asked::Needs(model)) => Ok(Json(json!({ "needs": model.id }))),
        Err(e) => Err(Failed::new(StatusCode::UNPROCESSABLE_ENTITY, e.0)),
    }
}

#[derive(Deserialize)]
struct Listen {
    path: String,
    #[serde(flatten)]
    which: speech::Which,
}

/// Start to listen to the recordings of a clip.
async fn listen(
    State(served): State<Served>,
    Json(of): Json<Listen>,
) -> Result<Json<Value>, Failed> {
    let path = clip_path(&of.path)?;
    let mut tries = 0;
    loop {
        let begun = served.module.listen(&served.engine, &path, of.which.clone()).await;
        // A recording that was just made can be on its way still, since the page's changes come by themselves.
        if begun.is_ok() || of.which.src.is_none() || tries == 15 {
            return asked(begun);
        }
        tries += 1;
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

#[derive(Deserialize)]
struct Speak {
    path: String,
    #[serde(default)]
    scenes: Vec<String>,
}

/// Start to have an AI voice read the script.
/// How the questions to Claude on a clip stand.
async fn questions(
    State(served): State<Served>,
    Query(q): Query<Which>,
) -> Result<Json<Value>, Failed> {
    let path = clip_path(&q.path)?;
    let store = served.module.store.clone();
    Ok(Json(json!({ "questions": blocking(move || store.posted.standing(&path)).await? })))
}

async fn speak(State(served): State<Served>, Json(of): Json<Speak>) -> Result<Json<Value>, Failed> {
    let path = clip_path(&of.path)?;
    asked(served.module.speak(&served.engine, &path, &of.scenes).await)
}

/// How far a task is, or its `result`. The page puts that into the live clip as a step of the person's.
async fn speech_task(
    State(served): State<Served>,
    Query(q): Query<WhichJob>,
) -> Result<Json<Value>, Failed> {
    let task = served.module.speech.task(q.id);
    let task = task.ok_or_else(|| Failed::missing("This is not running any more."))?;
    let mut out = speech::progress(&task);
    if let Some(Ok(made)) = task.result() {
        match served.module.made(&served.engine, made).await {
            Ok(result) => out["result"] = result,
            Err(e) => out["problem"] = json!(e.0),
        }
    }
    Ok(Json(out))
}

async fn stop_speech(
    State(served): State<Served>,
    Json(which): Json<WhichJob>,
) -> Result<Json<Value>, Failed> {
    if let Some(task) = served.module.speech.task(which.id) {
        task.stop();
    }
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
struct Export {
    path: String,
    #[serde(flatten)]
    order: Order,
}

/// Start a file, and say what to ask after it by.
async fn export(
    State(served): State<Served>,
    Json(of): Json<Export>,
) -> Result<Json<Value>, Failed> {
    let (id, _) = served.module.film(&served.engine, &clip_path(&of.path)?, of.order).await?;
    Ok(Json(json!({ "id": id })))
}

/// How long the film would be, and how long it would take to make. An order that cannot be made is an
/// answer too: its `problem`.
async fn export_cost(
    State(served): State<Served>,
    Json(of): Json<Export>,
) -> Result<Json<Value>, Failed> {
    let shot = served.module.shot(&served.engine, &clip_path(&of.path)?).await?;
    let (films, renderer) = (served.module.films.clone(), served.module.renderer.clone());
    let cost = blocking(move || films.pace.cost(&shot, &of.order, &renderer)).await?;
    Ok(Json(match cost {
        Ok(cost) => json!(cost),
        Err(why) => json!({ "problem": why }),
    }))
}

#[derive(Deserialize)]
struct ExportLook {
    #[serde(flatten)]
    of: Export,
    /// Also what only shows once the scenes are drawn.
    #[serde(default)]
    drawn: bool,
}

/// What needs a look in what would be exported.
async fn export_check(
    State(served): State<Served>,
    Json(ExportLook { of, drawn }): Json<ExportLook>,
) -> Result<Json<Checked>, Failed> {
    let path = clip_path(&of.path)?;
    Ok(Json(served.module.check_order(&served.engine, &path, &of.order, drawn).await?))
}

#[derive(Deserialize)]
struct WhichJob {
    id: u64,
}

impl Served {
    fn job(&self, id: u64) -> Result<Arc<Job>, Failed> {
        self.module.films.job(id).ok_or_else(|| Failed::missing("There is no such export."))
    }
}

async fn export_state(
    State(served): State<Served>,
    Query(q): Query<WhichJob>,
) -> Result<Json<Value>, Failed> {
    Ok(Json(served.job(q.id)?.state()))
}

async fn stop_export(
    State(served): State<Served>,
    Json(which): Json<WhichJob>,
) -> Result<Json<Value>, Failed> {
    served.job(which.id)?.stop();
    Ok(Json(json!({})))
}

/// The finished file, to save from the browser. A folder of frames comes as a zip file.
async fn export_file(
    State(served): State<Served>,
    Query(q): Query<WhichJob>,
) -> Result<Response, Failed> {
    let job = served.job(q.id)?;
    let Some(Ok(film)) = job.result() else {
        return Err(Failed::missing("This export has no file."));
    };
    let at = film_file(&served.module.root, &film);
    let gone = |_| Failed::missing("The file is not there any more.");
    let length = tokio::fs::metadata(&at).await.map_err(gone)?.len();
    // They can be larger than the memory should hold.
    let (send, pieces) = tokio::sync::mpsc::channel::<std::io::Result<Vec<u8>>>(2);
    let zipped = film.format.folder();
    if zipped && !pictures::fits(&at).map_err(gone)? {
        return Err(Failed::missing(
            "This folder is too large to download from here. It is in your project.",
        ));
    }
    let opened = if zipped { None } else { Some(std::fs::File::open(&at).map_err(gone)?) };
    tokio::task::spawn_blocking(move || {
        let give = |piece| send.blocking_send(Ok(piece)).is_ok();
        let sent = match opened {
            Some(file) => in_pieces(file, give),
            None => pictures::zip(&at, give),
        };
        // The browser then says that the download failed, instead of keeping half a file.
        if let Err(e) = sent {
            let _ = send.blocking_send(Err(e));
        }
    });
    let pieces = futures_util::stream::unfold(pieces, |mut pieces| async move {
        pieces.recv().await.map(|piece| (piece, pieces))
    });
    let mut answer = file(Body::from_stream(pieces), film.format.media_type(), FILE_CSP);
    if !zipped {
        answer.headers_mut().insert(header::CONTENT_LENGTH, length.into());
    }
    Ok(answer)
}

fn in_pieces(mut file: impl Read, mut give: impl FnMut(Vec<u8>) -> bool) -> std::io::Result<()> {
    loop {
        let mut piece = Vec::new();
        if file.by_ref().take(1 << 20).read_to_end(&mut piece)? == 0 || !give(piece) {
            return Ok(());
        }
    }
}

/// Start to publish the clip as it is now, and say what to ask after it by.
async fn publish(
    State(served): State<Served>,
    Json(which): Json<Which>,
) -> Result<Json<Value>, Failed> {
    let path = clip_path(&which.path)?;
    let (id, _) = served.module.start_publishing(&served.engine, &path).await?;
    Ok(Json(json!({ "id": id })))
}

impl Served {
    fn publishing(&self, id: u64) -> Result<Arc<Publishing>, Failed> {
        let found = self.module.publisher.get(id);
        found.ok_or_else(|| Failed::missing("The canvas does not know what became of this."))
    }
}

async fn publishing(
    State(served): State<Served>,
    Query(q): Query<WhichJob>,
) -> Result<Json<Value>, Failed> {
    Ok(Json(served.publishing(q.id)?.state()))
}

async fn stop_publishing(
    State(served): State<Served>,
    Json(which): Json<WhichJob>,
) -> Result<Json<Value>, Failed> {
    served.publishing(which.id)?.stop();
    Ok(Json(json!({})))
}

/// The versions of a clip, newest first, and whether it has changed since.
async fn published(
    State(served): State<Served>,
    Query(which): Query<Which>,
) -> Result<Json<Value>, Failed> {
    Ok(Json(served.module.published(&served.engine, &clip_path(&which.path)?).await?))
}

#[derive(Deserialize)]
struct OfVersion {
    path: String,
    version: String,
    file: String,
}

/// A file of a version, or the part of it that a player asks for. The pages of the other canvases load
/// it from here.
async fn published_file(
    State(served): State<Served>,
    Query(q): Query<OfVersion>,
    headers: HeaderMap,
) -> Result<Response, Failed> {
    let path = clip_path(&q.path)?;
    let root = served.module.root.clone();
    let missing = || Failed::missing("This version of the clip is not there any more.");
    let number = version_number(&q.version).ok_or_else(missing)?;
    let found = blocking(move || {
        let folder = root.join(&path);
        let version = read_version(&root, &folder, number)?;
        let named = version.files().find(|file| file.file == q.file)?.clone();
        let at = folder.join(PUBLISHED).join(&q.version).join(&named.file);
        Some((at, named.media_type))
    });
    let (at, kind) = found.await?.ok_or_else(missing)?;
    // What a file says of itself could be a page with a script in it.
    let kind = match kind.as_str() {
        "video/mp4" | "video/webm" | "image/png" => kind,
        "text/vtt" | "text/plain" => format!("{kind}; charset=utf-8"),
        _ => "application/octet-stream".into(),
    };
    let mut opened = tokio::fs::File::open(at).await.map_err(|_| missing())?;
    let whole = opened.metadata().await.map_err(|_| missing())?.len();
    let asked = headers.get(header::RANGE).and_then(|range| range.to_str().ok());
    let common = [
        (header::CONTENT_TYPE, kind),
        (header::ACCEPT_RANGES, "bytes".into()),
        (header::CACHE_CONTROL, "private, max-age=3600".into()),
        (HeaderName::from_static("x-content-type-options"), "nosniff".into()),
        (header::REFERRER_POLICY, "no-referrer".into()),
        (header::CONTENT_SECURITY_POLICY, FILE_CSP.into()),
    ];
    let (status, from, length) = match asked.map(|asked| part_of(asked, whole)) {
        None | Some(Part::Whole) => (StatusCode::OK, 0, whole),
        // A player that asks for the rest of a long video goes on asking after a piece of it.
        Some(Part::Some(from, to)) => {
            (StatusCode::PARTIAL_CONTENT, from, (to - from + 1).min(LARGEST_PART))
        }
        Some(Part::Outside) => {
            let range = [(header::CONTENT_RANGE, format!("bytes */{whole}"))];
            return Ok((StatusCode::RANGE_NOT_SATISFIABLE, range).into_response());
        }
    };
    let failed = |e: std::io::Error| ToolError::new(format!("The file could not be read: {e}."));
    opened.seek(SeekFrom::Start(from)).await.map_err(failed)?;
    let mut bytes = Vec::with_capacity(length as usize);
    opened.take(length).read_to_end(&mut bytes).await.map_err(failed)?;
    let mut response = (status, common, bytes).into_response();
    if status == StatusCode::PARTIAL_CONTENT {
        let range = format!("bytes {from}-{}/{whole}", from + length - 1);
        let range = range.parse().expect("it is digits");
        response.headers_mut().insert(header::CONTENT_RANGE, range);
    }
    Ok(response)
}

/// What a `Range` header asks for, of a file with `whole` bytes.
#[derive(Debug, PartialEq)]
enum Part {
    /// All of it, also when the header is one that need not be understood.
    Whole,
    /// From one byte to another, both included.
    Some(u64, u64),
    Outside,
}

fn part_of(range: &str, whole: u64) -> Part {
    let one = range.strip_prefix("bytes=").filter(|ranges| !ranges.contains(','));
    let Some((from, to)) = one.and_then(|range| range.trim().split_once('-')) else {
        return Part::Whole;
    };
    let number = |text: &str| text.parse::<u64>().ok();
    match (number(from), number(to)) {
        (Some(from), _) if from >= whole => Part::Outside,
        (Some(from), Some(to)) if to < from => Part::Whole,
        (Some(from), Some(to)) => Part::Some(from, to.min(whole - 1)),
        (Some(from), None) if to.is_empty() => Part::Some(from, whole - 1),
        (None, Some(last)) if from.is_empty() => match last.min(whole) {
            0 => Part::Outside,
            last => Part::Some(whole - last, whole - 1),
        },
        _ => Part::Whole,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mark_of_code_is_the_one_that_the_page_makes() {
        // The same is in canvas/test/leaving.test.ts.
        assert_eq!(mark_of("Zoë 🚀\n"), "10-b58a2cf3");
    }

    #[test]
    fn gives_the_part_that_is_asked_for() {
        for (asked, part) in [
            ("bytes=0-", Part::Some(0, 99)),
            ("bytes=10-19", Part::Some(10, 19)),
            ("bytes=90-500", Part::Some(90, 99)),
            ("bytes=-10", Part::Some(90, 99)),
            ("bytes=-500", Part::Some(0, 99)),
            ("bytes=100-", Part::Outside),
            ("bytes=-0", Part::Outside),
            ("bytes=5-1", Part::Whole),
            ("bytes=0-1,5-6", Part::Whole),
            ("lines=1-2", Part::Whole),
            ("bytes=a-b", Part::Whole),
        ] {
            assert_eq!(part_of(asked, 100), part, "{asked}");
        }
        assert_eq!(part_of("bytes=0-", 0), Part::Outside);
    }
}
