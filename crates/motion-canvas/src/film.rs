//! Frames of a clip: what Claude looks at and the pictures on the storyboard. canvas-motion draws them, in
//! processes of its own. `export.rs` makes files of them.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec, doc_key};
use canvas_motion::{Frames, Notes};
use clip_model::{BUILD, Clip, MANIFEST, Scene, code_file, frame_at, millis};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::cost::Pace;
use crate::edits::no_scene;
use crate::export::Job;
use crate::footage;
use crate::legible::Known;
use crate::live::Contents;
use crate::media::{Media, version_of};
use crate::module::{KIND, MotionModule, clip_path};
use crate::presence::Work;
use crate::scene::ready;
use crate::speech;
use crate::still;
use crate::store::read_folder;
use crate::style::Style;
use crate::suggest;
use crate::timeline::{TRACKS, Timeline};
use crate::tools::{blocking, path_schema, suggestion_schema};

/// The long side of a frame that Claude looks at, in pixels: enough to read small words.
const LOOK: f32 = 1024.0;
/// The most frames of one look.
const MOST_LOOKS: usize = 6;
/// The long side of a picture on the storyboard.
const CARD: f32 = 480.0;
/// How many of those are kept.
const KEPT: usize = 200;
/// The longer side of a clip's picture on the page of all files.
const COVER: f32 = 720.0;

pub fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec::new(
            "look",
            "See frames of a scene as they will be in the video. Look at every scene you write, once when it has landed and at moments when things move.",
            json!({
                "type": "object",
                "properties": {
                    "path": path_schema(),
                    "scene": { "type": "string", "description": "The scene's id." },
                    "at": { "type": "array", "items": { "type": "number", "minimum": 0 }, "maxItems": MOST_LOOKS, "description": "Seconds from the start of the scene. The moment when everything has arrived when missing." },
                    "suggestion": suggestion_schema()
                },
                "required": ["path", "scene"]
            }),
        )
        .read_only(),
    ]
}

/// Everything that is drawn here, for all clips.
#[derive(Default)]
pub struct Films {
    pub(crate) jobs: Mutex<(u64, HashMap<u64, Arc<Job>>)>,
    /// One export at a time, since each uses every processor.
    pub(crate) turn: Mutex<()>,
    /// How long drawing takes.
    pub(crate) pace: Pace,
    /// Pictures of scenes, by what they were drawn from.
    cards: Mutex<HashMap<[u8; 32], Arc<Vec<u8>>>>,
    /// The words of scenes.
    pub(crate) words: Known,
    /// The same for when a scene is empty or stands still.
    pub(crate) watched: still::Known,
    /// Held while the scenes of a clip are drawn to check them.
    pub(crate) looking: Arc<tokio::sync::Mutex<()>>,
}

/// A clip as it is at one moment, with all it is drawn from.
#[derive(Clone)]
pub struct Shot {
    pub contents: Contents,
    pub style: Style,
    pub(crate) root: PathBuf,
    pub(crate) folder: PathBuf,
    pub(crate) media: Arc<Media>,
    /// Where the pages are that come with the plugin.
    pub(crate) web: Option<PathBuf>,
}

impl Shot {
    /// Fails when the clip was deleted meanwhile, whose folder is not made again.
    pub(crate) fn still_there(&self) -> Result<(), String> {
        let there = self.folder.join(MANIFEST).exists();
        there.then_some(()).ok_or_else(|| "The clip was deleted.".to_string())
    }

    pub(crate) fn scene(&self, id: &str) -> Result<&Scene, String> {
        self.contents.clip.scene(id).ok_or_else(|| format!("There is no scene `{id}`."))
    }

    pub(crate) fn ready(&self, scene: &Scene) -> Result<canvas_motion::Scene, String> {
        self.ready_within(scene, None)
    }

    /// The same, when only this window of the scene is seen: left, top, width and height.
    pub(crate) fn ready_within(
        &self,
        scene: &Scene,
        window: Option<[f64; 4]>,
    ) -> Result<canvas_motion::Scene, String> {
        let mut ready = self.unlabelled(scene)?;
        speech::label(&mut ready, &self.contents, &scene.id, self.style.sans(), window);
        Ok(ready)
    }

    /// The same without the label of an AI voice, which is not of the scene's making.
    pub(crate) fn unlabelled(&self, scene: &Scene) -> Result<canvas_motion::Scene, String> {
        ready(&self.contents, scene, &self.style, &self.root, &self.folder)
    }

    /// Have the frames of the scene's videos there for as long as the answer is kept.
    pub(crate) fn footage(
        &self,
        scene: &Scene,
        ready: &mut canvas_motion::Scene,
        frames: &Frames,
        stop: impl Fn() -> bool,
    ) -> Result<Option<canvas_motion::Footage>, String> {
        if !footage::has_film(&self.contents, &scene.id) {
            return Ok(None);
        }
        let at = (&*self.root, &*self.folder);
        let made = footage::ready(&self.media, at, ready, frames, stop);
        made.map(Some).map_err(|why| format!("The scene `{}` cannot be drawn. {why}", scene.id))
    }

    /// The last frame of a scene, by number.
    fn last(&self, scene: &Scene) -> u32 {
        (frame_at(millis(scene.seconds), self.contents.clip.fps).max(1) - 1) as u32
    }

    /// The frame that shows a scene's moment, in seconds.
    pub(crate) fn frame(&self, scene: &Scene, at: f64) -> u32 {
        (frame_at(millis(at), self.contents.clip.fps) as u32).min(self.last(scene))
    }

    /// When everything of a scene has arrived and nothing has left, as well as can be.
    pub(crate) fn landed(&self, scene: &Scene) -> f64 {
        self.contents
            .timelines
            .get(&scene.id)
            .map_or(scene.seconds / 2.0, |timeline| landed(timeline, scene.seconds))
    }

    fn scale(&self, side: f32) -> f32 {
        let size = &self.contents.clip.size;
        (side / size.width.max(size.height) as f32).min(1.0)
    }
}

/// See [`Shot::landed`]. The page has the same in `canvas/src/timing.ts`.
fn landed(timeline: &Timeline, seconds: f64) -> f64 {
    let (mut last, mut room, mut leaves) = (0.0f64, 0.0f64, seconds);
    for track in
        timeline.get(TRACKS).and_then(Value::as_object).into_iter().flat_map(|t| t.values())
    {
        let end = |field: &str| {
            let at = track[field]["at"].as_f64()?;
            // How many copies there are is in the code, so this leaves room for a long row of them.
            let copies = track[field]["stagger"].as_f64().unwrap_or_default() * 20.0;
            let end = at + track[field]["dur"].as_f64()?;
            Some((at, end, end + copies))
        };
        if let Some((_, end, all)) = end("enter") {
            last = last.max(end);
            room = room.max(all);
        }
        if let Some((at, ..)) = end("exit") {
            leaves = leaves.min(at);
        }
        // A video shows most a moment after it has begun.
        let film = track["film"].get(0).and_then(|piece| {
            let long = piece["out"].as_f64()? - piece["in"].as_f64().unwrap_or_default();
            Some(piece["at"].as_f64()? + (long / 2.0).min(1.0))
        });
        last = last.max(film.unwrap_or_default());
        for (field, keys) in track.as_object().into_iter().flatten() {
            let end = keys.as_array().and_then(|keys| keys.last()?.get(0)?.as_f64());
            if let Some(end) = end.filter(|_| field != "origin") {
                last = last.max(end);
            }
        }
    }
    // That room does not go on to the end of the scene. Where things leave before all have come, the
    // moment before the first leaves shows most.
    (last.max(room.min(seconds * 0.8)) + 0.1).min(leaves).clamp(0.0, seconds)
}

impl MotionModule {
    /// The look of a clip, with what is wrong with its kit.
    pub(crate) async fn style(&self, clip: &Clip) -> Result<(Style, Vec<String>), ToolError> {
        let (kits, clip) = (self.kits.clone(), clip.clone());
        blocking(move || {
            let mut found = kits.for_clip(&clip.kit);
            let (style, problems) = Style::of(&clip, found.kit.as_ref());
            found.problems.extend(problems);
            found.problems.extend(speech::problem(&clip, found.kit.as_ref()));
            (style, found.problems)
        })
        .await
    }

    /// The same with fonts for every letter in it.
    pub(crate) async fn style_of(
        &self,
        contents: &Contents,
    ) -> Result<(Style, Vec<String>), ToolError> {
        let (style, problems) = self.style(&contents.clip).await?;
        let mut texts = serde_json::to_string(&contents.clip).unwrap_or_default();
        contents.files.values().for_each(|text| texts.push_str(text));
        Ok((blocking(move || style.writing(&texts)).await?, problems))
    }

    pub(crate) async fn shot(&self, engine: &Arc<Engine>, path: &str) -> Result<Shot, ToolError> {
        let live = self.open(engine, path).await?;
        let contents = self.store.contents(live.doc())?;
        let style = self.style_of(&contents).await?.0;
        let folder = self.root.join(path);
        let web = engine.config.web_dir.clone();
        Ok(Shot {
            contents,
            style,
            root: self.root.clone(),
            folder,
            media: self.media.clone(),
            web,
        })
    }

    /// The clip as it is, without opening it when no page has it open.
    async fn shot_of_files(&self, engine: &Arc<Engine>, path: &str) -> Result<Shot, ToolError> {
        if engine.docs.get(&doc_key(KIND, path)).is_some() {
            return self.shot(engine, path).await;
        }
        let (root, at) = (self.root.clone(), path.to_string());
        let (contents, problems) = blocking(move || read_folder(&root, &at, None)).await?;
        let Some(contents) = contents else {
            let why = problems.first().map(ToString::to_string).unwrap_or_default();
            return Err(ToolError::new(format!("The clip cannot be read: {why}.")));
        };
        let (style, _) = self.style(&contents.clip).await?;
        let folder = self.root.join(path);
        let web = engine.config.web_dir.clone();
        Ok(Shot {
            contents,
            style,
            root: self.root.clone(),
            folder,
            media: self.media.clone(),
            web,
        })
    }

    /// The first scene that plays and can be drawn, when everything has arrived, or `None` when there is none.
    pub(crate) async fn cover(
        &self,
        engine: &Arc<Engine>,
        path: &str,
    ) -> Result<Option<Vec<u8>>, ToolError> {
        let shot = self.shot_of_files(engine, path).await?;
        let built = |id: &str| shot.contents.files.contains_key(&code_file(id));
        let scenes = shot.contents.clip.scenes.iter().filter(|scene| !scene.hidden);
        let scenes = scenes.map(|scene| scene.id.clone()).filter(|id| built(id));
        for id in scenes.collect::<Vec<_>>() {
            if let Ok(picture) = self.picture(shot.clone(), &id, None, COVER).await {
                return Ok(Some(picture.to_vec()));
            }
        }
        Ok(None)
    }

    pub(crate) async fn look(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let id = arg_str(args, "scene")?.to_string();
        let mut shot = self.shot(engine, &path).await?;
        if let Some(suggestion) = arg_opt_str(args, "suggestion") {
            shot.contents = suggest::with(&shot.contents, suggestion)?;
            // It can have another kit or theme.
            shot.style = self.style_of(&shot.contents).await?.0;
        }
        let Some(scene) = shot.contents.clip.scene(&id).cloned() else {
            return no_scene(&shot.contents.clip, &id);
        };
        let live = self.open(engine, &path).await?;
        self.presence.show(&live, &Work::on_scene("Looking at", &id, &scene.name));
        let mut times: Vec<f64> =
            args["at"].as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
        times.truncate(MOST_LOOKS);
        if times.is_empty() {
            times.push(shot.landed(&scene));
        }
        let renderer = self.renderer.clone();
        let drawn = blocking(move || {
            let mut ready = shot.ready(&scene)?;
            let scale = shot.scale(LOOK);
            let fps = shot.contents.clip.fps;
            let mut out = Vec::new();
            for at in times {
                let frame = shot.frame(&scene, at);
                let frames = Frames { fps, range: frame..frame + 1, scale };
                let _footage = shot.footage(&scene, &mut ready, &frames, || false)?;
                let (png, notes) = renderer
                    .still(&ready, fps, frame, scale)
                    .map_err(|e| format!("The scene `{}` cannot be drawn. {e}", scene.id))?;
                out.push((f64::from(frame) / f64::from(fps), png, notes));
            }
            Ok(out)
        })
        .await?
        .map_err(|why: String| ToolError::new(why))?;
        let times: Vec<f64> = drawn.iter().map(|(at, ..)| (at * 1000.0).round() / 1000.0).collect();
        let mut notes: Vec<String> = Vec::new();
        for (_, _, found) in &drawn {
            notes.extend(
                said(&id, found)
                    .into_iter()
                    .filter(|note| !notes.contains(note))
                    .collect::<Vec<_>>(),
            );
        }
        let mut out = json!({ "scene": id, "at": times });
        if !notes.is_empty() {
            out["notes"] = json!(notes);
        }
        let out = ToolOutput::json(out);
        Ok(drawn.into_iter().fold(out, |out, (_, png, _)| out.with_png(png)))
    }

    /// A small picture of a scene when everything has arrived, or at `at`.
    pub(crate) async fn card(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        scene: &str,
        at: Option<f64>,
    ) -> Result<Arc<Vec<u8>>, ToolError> {
        self.picture(self.shot(engine, path).await?, scene, at, CARD).await
    }

    /// The same for a scene of a template.
    pub(crate) async fn template_card(
        &self,
        template: &str,
        scene: &str,
    ) -> Result<Arc<Vec<u8>>, ToolError> {
        let (module, id) = (self.clone(), template.to_string());
        let contents = blocking(move || module.template(&id)).await??;
        let (style, _) = self.style_of(&contents).await?;
        // It has no files but those in `contents`.
        let nowhere = self.root.join(BUILD);
        let shot = Shot {
            contents,
            style,
            root: self.root.clone(),
            folder: nowhere,
            media: self.media.clone(),
            web: None,
        };
        self.picture(shot, scene, None, CARD).await
    }

    /// A picture of a scene whose long side is `side`, kept for the next time.
    async fn picture(
        &self,
        shot: Shot,
        scene: &str,
        at: Option<f64>,
        side: f32,
    ) -> Result<Arc<Vec<u8>>, ToolError> {
        let (films, renderer, id) = (self.films.clone(), self.renderer.clone(), scene.to_string());
        let drawn = blocking(move || {
            let scene = shot.scene(&id)?;
            let mut ready = shot.ready(scene)?;
            let fps = shot.contents.clip.fps;
            let frame = shot.frame(scene, at.unwrap_or_else(|| shot.landed(scene)));
            let mut hash = Sha256::new();
            hash.update(frame.to_le_bytes());
            hash.update(side.to_le_bytes());
            hash.update(serde_json::to_vec(&ready).map_err(|e| e.to_string())?);
            for (_, piece) in footage::pieces(&shot.contents, &scene.id) {
                hash.update(version_of(&shot.folder.join(&piece.src)));
            }
            let key: [u8; 32] = hash.finalize().into();
            if let Some(card) = films.cards.lock().unwrap().get(&key) {
                return Ok(card.clone());
            }
            let scale = shot.scale(side);
            let frames = Frames { fps, range: frame..frame + 1, scale };
            let _footage = shot.footage(scene, &mut ready, &frames, || false)?;
            let still = renderer.still(&ready, fps, frame, scale);
            let card = Arc::new(still.map_err(|e| e.to_string())?.0);
            let mut cards = films.cards.lock().unwrap();
            if cards.len() >= KEPT {
                cards.clear();
            }
            cards.insert(key, card.clone());
            Ok(card)
        });
        drawn.await?.map_err(|why: String| ToolError::new(why))
    }
}

/// What a scene is that its frames do not show, as sentences.
pub(crate) fn said(scene: &str, notes: &Notes) -> Vec<String> {
    let names =
        |ids: &[String]| ids.iter().map(|id| format!("`{id}`")).collect::<Vec<_>>().join(", ");
    let mut out = Vec::new();
    if !notes.html.is_empty() {
        out.push(format!(
            "In the scene `{scene}`, {} cannot be exported: it is HTML or an animation of its own. Draw it with SVG and the timeline.",
            names(&notes.html)
        ));
    }
    if !notes.unused.is_empty() {
        out.push(format!(
            "In the scene `{scene}`, {} has a track, and the scene draws no such element.",
            names(&notes.unused)
        ));
    }
    out.extend(notes.missing.iter().map(|why| format!("In the scene `{scene}`: {why}")));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_moment_when_all_is_there() {
        let timeline = |text: &str| crate::timeline::read(text.as_bytes()).unwrap();
        let some = timeline(
            r#"{"version":1,"tracks":{"a":{"enter":{"at":0.2,"dur":0.6},"origin":[0.5,1]},"b":{"x":[[1,0],[2,5]],"exit":{"at":3,"dur":0.5}}}}"#,
        );
        assert_eq!(landed(&some, 4.0), 2.1);
        let none = timeline(r#"{"version":1}"#);
        assert_eq!(landed(&none, 4.0), 0.1);
    }
}
