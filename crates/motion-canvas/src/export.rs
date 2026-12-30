//! Files made from a clip: videos, GIFs, pictures of frames. [`write()`] makes one from a clip as it was at
//! one moment, and the rest is how Claude and the page ask for it and follow it.

use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use canvas_engine::tools::arg_str;
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use canvas_motion::{Frame, Frames, RenderError, Renderer, Video, encode_png};
use clip_model::{BUILD, Caption, Clip, Scene, Size, code_file, frame_at, millis};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::begins::Begins;
use crate::captions::{self, Show};
use crate::check::{Checked, Shown};
use crate::edit_list;
use crate::film::{Films, Shot, said};
use crate::footage;
use crate::framing::{self, Framing, colour};
use crate::live::Contents;
use crate::lottie_file;
use crate::machine;
use crate::module::{MotionModule, clip_path, project_path};
use crate::pictures::{Pictures, put};
use crate::presence::Work;
use crate::sound;
use crate::store::inside;
use crate::tools::{err, path_schema, shapes};
use crate::web_page;

/// The heights a landscape clip is offered in. For other shapes it is the short side.
pub const HEIGHTS: [u32; 5] = [360, 540, 720, 1080, 2160];
/// Frames a second in a GIF. It counts in hundredths of a second, and these are whole ones.
const GIF_RATES: [u32; 3] = [10, 20, 25];

/// How often a tool that waits for a file tells the pages that Claude still does.
const STILL_THERE: Duration = Duration::from_secs(10);

/// What can be made of a clip.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    #[default]
    Mp4,
    Gif,
    WebM,
    /// ProRes 4444, for video editors.
    Mov,
    /// A folder with a PNG of each frame.
    Frames,
    /// A PNG of one moment.
    Png,
    /// One HTML file that plays the clip and lets a person change its words, numbers and timing.
    Html,
    /// A Lottie file, for apps and pages.
    Lottie,
    /// A folder with a MOV of each scene, the sound, and an OpenTimelineIO file that puts them in order.
    Otio,
}

impl Format {
    pub const ALL: [Self; 9] = [
        Self::Mp4,
        Self::Gif,
        Self::WebM,
        Self::Mov,
        Self::Frames,
        Self::Png,
        Self::Html,
        Self::Lottie,
        Self::Otio,
    ];

    /// The name of the file goes on with this.
    fn ending(self) -> &'static str {
        match self {
            Self::Mp4 => ".mp4",
            Self::Gif => ".gif",
            Self::WebM => ".webm",
            Self::Mov => ".mov",
            Self::Frames => "-frames",
            Self::Png => ".png",
            Self::Html => ".html",
            Self::Lottie => ".json",
            Self::Otio => "-edit",
        }
    }

    pub fn media_type(self) -> &'static str {
        match self {
            Self::Mp4 => "video/mp4",
            Self::Gif => "image/gif",
            Self::WebM => "video/webm",
            Self::Mov => "video/quicktime",
            Self::Frames | Self::Otio => "application/zip",
            Self::Png => "image/png",
            Self::Html => "text/html",
            Self::Lottie => "application/json",
        }
    }

    /// As it reads in a sentence.
    fn called(self) -> &'static str {
        match self {
            Self::Mp4 => "an MP4",
            Self::Gif => "a GIF",
            Self::WebM => "a WebM",
            Self::Mov => "a MOV",
            Self::Frames => "a folder of frames",
            Self::Png => "a picture",
            Self::Html => "a page",
            Self::Lottie => "a Lottie file",
            Self::Otio => "an edit list",
        }
    }

    /// Whether it is a folder of files.
    pub fn folder(self) -> bool {
        matches!(self, Self::Frames | Self::Otio)
    }

    /// How ffmpeg makes it. The others need no ffmpeg.
    fn video(self) -> Option<canvas_motion::Format> {
        Some(match self {
            Self::Mp4 => canvas_motion::Format::Mp4,
            Self::Gif => canvas_motion::Format::Gif,
            Self::WebM => canvas_motion::Format::WebM,
            Self::Mov | Self::Otio => canvas_motion::Format::Mov,
            Self::Frames | Self::Png | Self::Html | Self::Lottie => return None,
        })
    }

    /// Whether it can leave the background see-through.
    fn clear(self) -> bool {
        self != Self::Html && self.video().is_none_or(canvas_motion::Format::clear)
    }

    /// Whether there can be sound in what is made, or beside it.
    fn heard(self) -> bool {
        self.sound() || matches!(self, Self::Html | Self::Otio)
    }

    pub(crate) fn sound(self) -> bool {
        self.video().is_some_and(canvas_motion::Format::sound)
    }
}

/// What to make a file of, and which.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Order {
    pub format: Format,
    /// One scene, or the whole clip when missing.
    pub scene: Option<String>,
    /// Only the part between these seconds, of the scene when one is named and else of the clip.
    pub from: Option<f64>,
    pub to: Option<f64>,
    /// The moment of a picture, counted in the same way.
    pub at: Option<f64>,
    /// The shape of the frame, such as `9:16`. As the clip is when missing.
    pub shape: Option<String>,
    /// Fill a frame of another shape, and cut off what does not fit.
    pub fill: bool,
    /// The short side of the frame in pixels.
    pub height: Option<u32>,
    pub fps: Option<u32>,
    /// Leave out the colour behind the scenes.
    pub clear: bool,
    /// Leave out the sound.
    pub silent: bool,
    pub captions: Option<Show>,
    /// The language of the captions. The first that the clip has when missing.
    pub language: Option<String>,
}

/// Frames of one scene, in the order they are exported.
pub(crate) struct Part<'a> {
    pub scene: &'a Scene,
    /// By their number in the scene.
    pub frames: Range<u32>,
    /// Whether it is the whole scene.
    pub whole: bool,
    /// How it takes over from the scene before it, and which that is.
    pub begins: Option<(Begins, &'a Scene)>,
}

/// An order worked out for a clip.
pub(crate) struct Plan<'a> {
    pub parts: Vec<Part<'a>>,
    /// The same frames by their number in the clip, or in the scene when the order names one.
    pub frames: Range<u64>,
    pub fps: u32,
    pub scale: f32,
    /// The frame, when it has another shape than the clip.
    pub framing: Option<Framing>,
}

impl Plan<'_> {
    pub fn count(&self) -> u64 {
        self.frames.end - self.frames.start
    }

    pub fn seconds(&self) -> f64 {
        self.count() as f64 / f64::from(self.fps)
    }
}

impl Order {
    /// Which frames of which scenes it is about, or why it cannot be.
    pub(crate) fn plan<'a>(&self, shot: &'a Shot) -> Result<Plan<'a>, String> {
        let clip = &shot.contents.clip;
        let fps = match (self.format, self.fps) {
            (Format::Gif, None) => 20,
            (Format::Gif, Some(fps)) if GIF_RATES.contains(&fps) => fps,
            (Format::Gif, Some(_)) => {
                return Err("A GIF can have 10, 20 or 25 frames a second.".into());
            }
            (_, None) => clip.fps,
            (_, Some(fps)) if fps == clip.fps || matches!(fps, 30 | 60) => fps,
            _ => return Err("A video can have 30 or 60 frames a second.".into()),
        };
        if self.height.is_some_and(|side| !HEIGHTS.contains(&side)) {
            return Err("The short side can be 360, 540, 720, 1080 or 2160 pixels.".into());
        }
        let short = clip.size.width.min(clip.size.height);
        let (framing, scale) = match self.other_shape(clip)? {
            Some(shape) => {
                let (framing, scale) = Framing::new(&clip.size, &shape, self.height, self.fill);
                (Some(framing), scale)
            }
            None => (None, self.height.map_or(1.0, |side| side as f32 / short as f32)),
        };
        if self.clear && !self.format.clear() {
            return Err(format!(
                "{} has no clear background. Use a MOV for a video editor, a WebM for a web page, or \
                 pictures.",
                capital(self.format.called())
            ));
        }
        // One scene is shown whether it is hidden or not.
        let all: Vec<(&Scene, u64, u64)> = match &self.scene {
            Some(id) => {
                let scene = shot.scene(id)?;
                vec![(scene, 0, frame_at(millis(scene.seconds), fps).max(1))]
            }
            None => {
                let spans = clip.spans(fps).into_iter();
                let spans = spans.filter_map(|span| {
                    Some((clip.scene(&span.scene)?, span.start, span.start + span.frames))
                });
                spans.collect()
            }
        };
        let Some(&(.., length)) = all.last() else {
            return Err("There is nothing to export: the clip has no scene that plays.".into());
        };
        let frame = |seconds: f64| frame_at(millis(seconds), fps).min(length);
        let frames = match self.format {
            Format::Png => {
                let at = self.at.map_or(0, frame).min(length.saturating_sub(1));
                at..at + 1
            }
            _ => self.from.map_or(0, frame)..self.to.map_or(length, frame),
        };
        if frames.is_empty() {
            return Err("There is nothing to export between those two moments.".into());
        }
        let before: Vec<_> = [None].into_iter().chain(all.iter().map(|one| Some(one.0))).collect();
        let parts = all.into_iter().zip(before).filter_map(|((scene, start, end), before)| {
            let (from, to) = (frames.start.max(start), frames.end.min(end));
            let number = |frame: u64| (frame - start) as u32;
            let whole = (from, to) == (start, end);
            (from < to).then(|| {
                let frames = number(from)..number(to);
                // After a scene that is not drawn yet, and not in this export, it begins with a cut.
                let drawn = |scene: &Scene| shot.contents.files.contains_key(&code_file(&scene.id));
                let begins = Begins::of(scene).zip(before);
                let begins =
                    begins.filter(|(how, before)| frames.start < how.frames(fps) && drawn(before));
                Part { scene, frames, whole, begins }
            })
        });
        let parts: Vec<_> = parts.collect();
        let undrawn = |part: &&Part| !shot.contents.files.contains_key(&code_file(&part.scene.id));
        let undrawn: Vec<_> = parts.iter().filter(undrawn).map(|part| &*part.scene.name).collect();
        if !undrawn.is_empty() {
            return Err(format!(
                "{} not drawn yet. Ask the AI to draw what is missing, or leave it out, and export again.",
                match &undrawn[..] {
                    [one] => format!("The scene “{one}” is"),
                    all => format!("The scenes “{}” are", all.join("”, “")),
                }
            ));
        }
        if matches!(self.format, Format::Html | Format::Lottie) {
            let film = parts.iter().find(|part| footage::has_film(&shot.contents, &part.scene.id));
            if let Some(Part { scene, .. }) = film {
                return Err(format!(
                    "The scene “{}” has a video in it, which {} cannot hold. Export an MP4 or another \
                     video.",
                    scene.name,
                    self.format.called()
                ));
            }
        }
        if (self.format, self.captions) == (Format::Html, Some(Show::Picture)) {
            return Err("A page cannot draw captions. Ask for them as an SRT or VTT file.".into());
        }
        if self.format == Format::Png && matches!(self.captions, Some(Show::Srt | Show::Vtt)) {
            return Err("A picture has no file of captions. Ask for them in the picture.".into());
        }
        self.words(shot)?;
        Ok(Plan { parts, frames, fps, scale, framing })
    }

    /// The shape of the frame, when it is another than the clip's.
    fn other_shape(&self, clip: &Clip) -> Result<Option<Size>, String> {
        let Some(shape) = &self.shape else { return Ok(None) };
        let size = Size::of_shape(shape)
            .ok_or_else(|| format!("The shape can be {}.", shapes().join(", ")))?;
        let same = size.width * clip.size.height == size.height * clip.size.width;
        Ok((!same).then_some(size))
    }

    /// The frame that it is put in, as large as the clip, when that has another shape.
    pub(crate) fn framing(&self, clip: &Clip) -> Result<Option<Framing>, String> {
        let shape = self.other_shape(clip)?;
        Ok(shape.map(|shape| Framing::new(&clip.size, &shape, None, self.fill).0))
    }

    /// What is beside a picture that does not fill its frame.
    pub(crate) fn behind(&self, shot: &Shot) -> Option<[u8; 4]> {
        (!self.clear).then(|| colour(shot.style.paper()))
    }

    /// What it shows of each scene, and whether that is all that plays. It is empty when nothing would be
    /// exported, and the export says why.
    pub(crate) fn shown(&self, clip: &Clip) -> (Vec<Shown>, bool) {
        let spans = clip.spans(clip.fps);
        let seconds = |frames: u64| frames as f64 / f64::from(clip.fps);
        let start_of = |id: &str| spans.iter().find(|span| span.scene == id).map(|span| span.start);
        // One scene is counted from its own start.
        let all: Vec<_> = match &self.scene {
            Some(id) => {
                let scene = clip.scene(id).into_iter();
                let length = |scene: &Scene| frame_at(millis(scene.seconds), clip.fps).max(1);
                scene.map(|scene| (id.clone(), 0, length(scene))).collect()
            }
            None => spans.iter().map(|s| (s.scene.to_string(), s.start, s.frames)).collect(),
        };
        let length = all.last().map_or(0, |(_, start, frames)| start + frames);
        let frame = |seconds: f64| frame_at(millis(seconds), clip.fps).min(length);
        let frames = match self.format {
            Format::Png => {
                let at = self.at.map_or(0, frame).min(length.saturating_sub(1));
                at..at + 1
            }
            _ => self.from.map_or(0, frame)..self.to.map_or(length, frame),
        };
        // One scene can be all that plays.
        let named = self.scene.as_ref();
        let plays = named.is_none_or(|id| spans.iter().all(|span| span.scene == *id));
        let every = plays && !spans.is_empty() && frames == (0..length);
        let shown = all.into_iter().filter_map(|(scene, start, length)| {
            let (from, to) = (frames.start.max(start), frames.end.min(start + length));
            (from < to).then(|| Shown {
                start: start_of(&scene).map(seconds),
                scene,
                from: seconds(from - start),
                to: seconds(to - start),
                whole: to - from == length,
            })
        });
        (shown.collect(), every)
    }

    /// The captions that it asks for.
    fn words(&self, shot: &Shot) -> Result<Vec<Caption>, String> {
        if self.captions.is_none() {
            return Ok(Vec::new());
        }
        let found = captions::chosen(&shot.contents, self.language.as_deref());
        let found = found.map(|(_, found)| found).filter(|found| !found.is_empty());
        found.ok_or_else(|| match &self.language {
            Some(language) => format!("The clip has no captions in `{language}` to export."),
            None => "The clip has no captions to export.".into(),
        })
    }

    /// The scene of a part as it is drawn for this order.
    pub(crate) fn ready(&self, shot: &Shot, scene: &Scene) -> Result<canvas_motion::Scene, String> {
        let size = &shot.contents.clip.size;
        // Where the edges are cut, the captions and the label of an AI voice stay inside.
        let window = self.framing(&shot.contents.clip)?.map(|framing| framing.window(size));
        let mut ready = shot.ready_within(scene, window)?;
        if self.clear {
            ready.background = None;
        }
        if self.captions == Some(Show::Picture) {
            captions::burn(
                &mut ready,
                &self.words(shot)?,
                &scene.id,
                &shot.style,
                shot.contents.clip.extra.get(captions::LOOK),
                window,
            );
        }
        Ok(ready)
    }

    /// What its file is called, in the clip's `build` folder.
    fn name(&self, contents: &Contents) -> String {
        let mut name = file_name(&contents.clip.title);
        if let Some(scene) = &self.scene {
            name += &format!("-{scene}");
        }
        if let (Some(shape), Ok(Some(_))) = (&self.shape, self.other_shape(&contents.clip)) {
            name += &format!("-{}", shape.replace(':', "x"));
        }
        let seconds = |at: f64| format!("-{}s", millis(at) as f64 / 1000.0);
        if self.format == Format::Png {
            name += &seconds(self.at.unwrap_or_default());
        } else if self.from.is_some() || self.to.is_some() {
            name += &seconds(self.from.unwrap_or_default());
            name += &self.to.map(seconds).unwrap_or_else(|| "-end".into());
        }
        // One in each language is a file of its own.
        if self.captions.is_some()
            && captions::all(contents).0.values().filter(|it| !it.is_empty()).count() > 1
            && let Some((language, _)) = captions::chosen(contents, self.language.as_deref())
        {
            name += &format!("-{language}");
        }
        name + self.format.ending()
    }
}

/// A file that was made.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Film {
    /// The file, or the folder of frames, from the project's folder.
    pub file: String,
    pub format: Format,
    pub seconds: f64,
    pub frames: u64,
    pub fps: u32,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
    /// Whether something is heard in it.
    pub sound: bool,
    /// The file with the captions, when they were asked for beside it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub captions: Option<String>,
    /// What it does not show, as sentences.
    pub notes: Vec<String>,
}

impl Film {
    /// What was made at `to`.
    pub(crate) fn of(
        shot: &Shot,
        order: &Order,
        plan: &Plan,
        to: &Path,
        (width, height): (u32, u32),
        sound: bool,
        notes: Vec<String>,
    ) -> Result<Self, String> {
        Ok(Self {
            file: project_path(&shot.root, to).ok_or("The name of the file cannot be read.")?,
            format: order.format,
            seconds: if order.format == Format::Png { 0.0 } else { plan.seconds() },
            frames: plan.count(),
            fps: plan.fps,
            width,
            height,
            bytes: size_of(to),
            sound,
            captions: None,
            notes,
        })
    }
}

/// A file that is being made, or was.
pub struct Job {
    pub(crate) done: AtomicU64,
    total: AtomicU64,
    stop: AtomicBool,
    result: Mutex<Option<Result<Film, String>>>,
}

impl Job {
    pub(crate) fn new() -> Self {
        Self {
            done: AtomicU64::new(0),
            total: AtomicU64::new(0),
            stop: AtomicBool::new(false),
            result: Mutex::new(None),
        }
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }

    pub(crate) fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    pub fn result(&self) -> Option<Result<Film, String>> {
        self.result.lock().unwrap().clone()
    }

    /// For a page: how far it is, and the file or why there is none.
    pub fn state(&self) -> Value {
        let mut out = json!({
            "done": self.done.load(Ordering::Relaxed),
            "total": self.total.load(Ordering::Relaxed),
        });
        match self.result() {
            None => {}
            Some(Ok(film)) => out["film"] = json!(film),
            Some(Err(why)) => out["problem"] = json!(why),
        }
        out
    }
}

impl Films {
    pub fn job(&self, id: u64) -> Option<Arc<Job>> {
        self.jobs.lock().unwrap().1.get(&id).cloned()
    }

    /// Stop every export, and say whether one is still at it.
    pub(crate) fn halt(&self) -> bool {
        let jobs = self.jobs.lock().unwrap();
        let going = jobs.1.values().filter(|job| job.result().is_none());
        going.map(|job| job.stop()).count() > 0
    }

    fn start(&self) -> (u64, Arc<Job>) {
        let job = Arc::new(Job::new());
        let mut jobs = self.jobs.lock().unwrap();
        // Counted from the time, so that a page which asks for one of an engine before this one, which
        // has stopped, is not given another.
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
        jobs.0 = (jobs.0 + 1).max(now as u64);
        let id = jobs.0;
        // The ones a page may still ask about are the last few.
        let mut ids: Vec<u64> = jobs.1.keys().copied().collect();
        ids.sort_unstable_by(|a, b| b.cmp(a));
        let last = ids.get(19).copied().unwrap_or(0);
        jobs.1.retain(|old, job| job.result().is_none() || *old > last);
        jobs.1.insert(id, job.clone());
        (id, job)
    }
}

pub fn specs() -> Vec<ToolSpec> {
    vec![ToolSpec::new(
        "export",
        "Make a file of the whole clip, of one scene or of a part, in the clip's `build/` folder: a video with its sound, a GIF or pictures. The clip is checked first, and `check` in the answer has what the person should know of. Fix it and export again, or tell them.",
        json!({
            "type": "object",
            "properties": {
                "path": path_schema(),
                "format": { "enum": Format::ALL, "description": "`mp4` when missing, for mail, chat and slides. `gif` for documents and tickets, `webm` for web pages, `mov` (ProRes 4444) for video editors, `frames` for a folder with a PNG of each frame, `png` for a picture of one moment, `html` for one file that plays in any browser, offline, and in which people can change words, numbers and timing, `lottie` for an app or a page that plays Lottie files, without sound, `otio` to go on in a video editor: a folder with a MOV of each scene, the sound and an OpenTimelineIO file." },
                "scene": { "type": "string", "description": "The id of one scene. The whole clip when missing." },
                "from": { "type": "number", "minimum": 0, "description": "Start at this second of the clip, or of the scene when one is named." },
                "to": { "type": "number", "minimum": 0, "description": "End at this second, counted in the same way." },
                "at": { "type": "number", "minimum": 0, "description": "The moment of a `png`, in seconds, counted in the same way." },
                "shape": { "enum": shapes(), "description": "The shape of the frame. As the clip is when missing. In another one, all of the picture shows, with the background of the clip beside it. To lay the scenes out for that shape instead, change the clip's `shape` with edit_clip." },
                "fill": { "type": "boolean", "description": "`true` fills a frame of another `shape` and cuts off what does not fit. Look at what is lost: words near an edge go first." },
                "height": { "enum": HEIGHTS, "description": "The short side in pixels. As the clip is when missing, and 540 for a GIF." },
                "fps": { "enum": [10, 20, 25, 30, 60], "description": "30 or 60, and as the clip is when missing. A GIF has 10, 20 or 25, and 20 when missing." },
                "clear": { "type": "boolean", "description": "Leave out the color behind the scenes, to lay the clip over something else. For every format but `mp4`, `gif` and `html`. A scene that fills its frame itself still covers everything." },
                "captions": { "enum": ["picture", "srt", "vtt"], "description": "Draw the clip's captions into the picture, or put them in a file beside the video. Neither when missing." },
                "language": { "type": "string", "description": "Which captions, when the clip has several languages." },
                "silent": { "type": "boolean", "description": "`true` leaves the sound out. The clip keeps it." }
            },
            "required": ["path"]
        }),
    )]
}

impl MotionModule {
    pub(crate) async fn export(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        // A field that is null is one that was left out.
        let given = args.as_object().into_iter().flatten().filter(|(_, value)| !value.is_null());
        let given = given.map(|(name, value)| (name.clone(), value.clone())).collect();
        let mut order: Order = serde_json::from_value(Value::Object(given))
            .map_err(|e| ToolError::new(e.to_string()))?;
        if order.format == Format::Gif {
            order.height = order.height.or(Some(540));
        }
        let live = self.open(engine, &path).await?;
        let checked = self.check_order(engine, &path, &order, true).await?;
        let (_, job) = self.film(engine, &path, order).await?;
        let mut said: Option<tokio::time::Instant> = None;
        loop {
            match job.result() {
                Some(Ok(film)) => {
                    self.presence.show(&live, &Work::on_clip("Exported the clip"));
                    let mut out = json!(film);
                    if checked != Checked::default() {
                        out["check"] = json!(checked);
                    }
                    return Ok(ToolOutput::json(out));
                }
                Some(Err(why)) => return err(why),
                None => {}
            }
            if said.is_none_or(|at| at.elapsed() > STILL_THERE) {
                self.presence.show(&live, &Work::on_clip("Exporting the clip"));
                said = Some(tokio::time::Instant::now());
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    /// The check of what an order is about.
    pub(crate) async fn check_order(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        order: &Order,
        drawn: bool,
    ) -> Result<Checked, ToolError> {
        self.check_shown(engine, path, order, drawn).await
    }

    /// Start to make a file of the clip as it is now.
    pub(crate) async fn film(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        order: Order,
    ) -> Result<(u64, Arc<Job>), ToolError> {
        let mut shot = self.shot(engine, path).await?;
        if order.silent || !order.format.heard() {
            // A file in which nobody speaks does not say who does.
            shot.contents.clip.audio.clear();
        }
        let (id, job) = self.films.start();
        let (films, renderer, mine) = (self.films.clone(), self.renderer.clone(), job.clone());
        tokio::task::spawn_blocking(move || {
            // A panic still ends the wait.
            let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _turn = films.turn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                shot.still_there()?;
                let to = shot.folder.join(BUILD).join(order.name(&shot.contents));
                let began = Instant::now();
                let made = write(&shot, &order, &to, &renderer, &mine);
                if made.is_ok() {
                    films.pace.learn(&shot, &order, began.elapsed());
                }
                made
            }));
            let made = made.unwrap_or_else(|_| Err("The export stopped unexpectedly.".into()));
            *mine.result.lock().unwrap() = Some(made);
        });
        Ok((id, job))
    }
}

/// What takes the frames.
enum Out {
    Video(Video),
    Pictures(Pictures),
    /// One picture, once it is there.
    Picture(Vec<u8>),
}

/// Make the file `to` that `order` asks for. The folder it is in is made when it is not there. What was at
/// `to` stays until the new one is whole. Blocks, and gives up when the job is stopped.
pub(crate) fn write(
    shot: &Shot,
    order: &Order,
    to: &Path,
    renderer: &Renderer,
    job: &Job,
) -> Result<Film, String> {
    let plan = order.plan(shot)?;
    let mut film = write_plan(shot, order, &plan, to, renderer, job)?;
    let words = order.words(shot)?;
    if let Some(kind @ (Show::Srt | Show::Vtt)) = order.captions {
        let part = [plan.frames.start, plan.frames.end].map(|n| n as f64 / f64::from(plan.fps));
        let text =
            captions::file(&words, &shot.contents.clip, order.scene.as_deref(), Some(part), kind);
        // A folder has no ending of its own to take off, and a point in its name can be of a time.
        let mut name = to.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let ending = order.format.ending();
        if ending.starts_with('.') {
            name.truncate(name.len() - ending.len());
        }
        let beside = to.with_file_name(name + if kind == Show::Vtt { ".vtt" } else { ".srt" });
        put(&beside, text.as_bytes())?;
        film.captions = project_path(&shot.root, &beside);
    }
    let shows = |id: &str| plan.parts.iter().any(|part| part.scene.id == id);
    match words.iter().filter(|it| it.check && shows(&it.scene)).count() {
        0 => {}
        1 => film
            .notes
            .push("One caption was written by the AI, and nobody has checked it yet.".into()),
        open => film.notes.push(format!(
            "{open} captions were written by the AI, and nobody has checked them yet."
        )),
    }
    Ok(film)
}

/// The same with the frames that `plan` has.
pub(crate) fn write_plan(
    shot: &Shot,
    order: &Order,
    plan: &Plan,
    to: &Path,
    renderer: &Renderer,
    job: &Job,
) -> Result<Film, String> {
    let ffmpeg = match order.format.video() {
        None => None,
        Some(format) => {
            let ffmpeg = machine::ffmpeg().ok_or_else(|| {
                format!(
                    "This machine has no ffmpeg, which {} needs. Install ffmpeg and export again.",
                    order.format.called()
                )
            })?;
            if !ffmpeg.writes(format, false) {
                return Err(format!(
                    "The ffmpeg on this machine cannot write {}. Install a full build of ffmpeg, or \
                     choose another format.",
                    order.format.called()
                ));
            }
            Some((ffmpeg, format))
        }
    };
    // One that is a part of another counts for that one.
    let _ = job.total.compare_exchange(0, plan.count(), Ordering::Relaxed, Ordering::Relaxed);
    let folder = to.parent().ok_or("A file needs a folder.")?;
    if !inside(&shot.root, to) {
        return Err(format!("The clip's `{BUILD}` folder leads outside the project."));
    }
    std::fs::create_dir_all(folder)
        .map_err(|_| format!("The clip's `{BUILD}` folder could not be made. See whether a file has its name, or whether the clip's folder can be written to."))?;
    match order.format {
        Format::Html => return web_page::make(shot, order, plan, to, job),
        Format::Lottie => return lottie_file::make(shot, order, plan, to, renderer, job),
        Format::Otio => return edit_list::make(shot, order, plan, to, renderer, job),
        _ => {}
    }

    let heard = (order.format.sound() && !order.silent)
        .then(|| sound::for_film(shot, order.scene.as_deref(), plan.fps, plan.frames.clone()));
    let mut sound = heard.as_ref().and_then(|heard| heard.file.as_deref());
    let mut notes = Vec::new();
    if sound.is_some() && ffmpeg.as_ref().is_some_and(|(it, format)| !it.writes(*format, true)) {
        sound = None;
        notes.push(
            "The video has no sound, because the ffmpeg on this machine cannot write it.".into(),
        );
    }
    let stop = || job.stopped();
    let halted = |e: &dyn std::fmt::Display| match job.stopped() {
        true => "The export was stopped.".to_string(),
        false => e.to_string(),
    };
    let behind = order.behind(shot).unwrap_or_default();
    let mut out: Option<Out> = None;
    let (mut width, mut height) = (0, 0);
    let mut solid = Vec::new();
    for Part { scene, frames, begins, .. } in &plan.parts {
        let mut ready = order.ready(shot, scene)?;
        let before = match begins {
            Some((how, before)) => {
                Some((how, last_frame(shot, order, before, plan, renderer, job)?))
            }
            None => None,
        };
        let frames = Frames { fps: plan.fps, range: frames.clone(), scale: plan.scale };
        let footage = shot.footage(scene, &mut ready, &frames, stop);
        if stop() {
            return Err("The export was stopped.".into());
        }
        let _footage = footage?;
        let out = match &mut out {
            Some(out) => out,
            None => {
                (width, height) = framing::size(plan.framing, &frames, &ready)?;
                out.insert(match &ffmpeg {
                    Some((ffmpeg, format)) => {
                        let (size, fps) = ((width, height), plan.fps);
                        let video = ffmpeg.video(*format, to, size, fps, sound, order.clear);
                        Out::Video(video.map_err(|e| e.to_string())?)
                    }
                    None if order.format == Format::Png => Out::Picture(Vec::new()),
                    None => Out::Pictures(Pictures::beside(to)?),
                })
            }
        };
        if let Out::Video(video) = out {
            video.cut(stop).map_err(|e| halted(&e))?;
        }
        let mut covers = order.clear;
        let found = renderer.draw(&ready, &frames, |frame| {
            if job.stopped() {
                return Err(RenderError::Stopped);
            }
            let part = |how: &Begins| how.part(f64::from(frame.number) / f64::from(plan.fps));
            let mixed = before.as_ref().filter(|(how, _)| part(how) < 1.0);
            let mixed = mixed
                .map(|(how, before)| how.mix(before, &frame, part(how), &shot.contents.clip.size));
            let frame = match &mixed {
                Some(pixels) => Frame { pixels, ..frame },
                None => frame,
            };
            // Judged before it gets another shape, since what is beside it then is always clear.
            covers = covers && !see_through(&frame);
            let framed = plan.framing.map(|framing| framing.put(&frame, behind));
            let frame = match &framed {
                Some(pixels) => Frame { width, height, pixels, ..frame },
                None => frame,
            };
            match out {
                Out::Video(video) => video.add(&frame)?,
                Out::Pictures(pictures) => pictures.add(&frame).map_err(RenderError::Renderer)?,
                Out::Picture(png) => *png = encode_png(&frame)?,
            }
            job.done.fetch_add(1, Ordering::Relaxed);
            Ok(())
        });
        if job.stopped() {
            return Err("The export was stopped.".into());
        }
        let found =
            found.map_err(|e| format!("The scene “{}” could not be exported. {e}", scene.name))?;
        notes.extend(said(&scene.id, &found));
        if covers {
            solid.push(&*scene.name);
        }
    }
    match out {
        Some(Out::Video(video)) => video.finish_unless(stop).map_err(|e| halted(&e))?,
        Some(Out::Pictures(pictures)) => pictures.finish()?,
        Some(Out::Picture(png)) => put(to, &png)?,
        None => {}
    }
    if !solid.is_empty() {
        notes.push(format!(
            "“{}” {}, so nothing shows through. Take the background away for a scene that is clear.",
            solid.join("”, “"),
            if solid.len() == 1 { "fills its whole frame" } else { "fill their whole frames" }
        ));
    }
    let sound = sound.is_some();
    notes.extend(heard.into_iter().flat_map(|heard| heard.notes));
    Film::of(shot, order, plan, to, (width, height), sound, notes)
}

/// The pixels that a scene ends with, which stand still while the next one takes over.
fn last_frame(
    shot: &Shot,
    order: &Order,
    scene: &Scene,
    plan: &Plan,
    renderer: &Renderer,
    job: &Job,
) -> Result<Vec<u8>, String> {
    let mut ready = order.ready(shot, scene)?;
    let last = Frames::of(&ready, plan.fps).range.end - 1;
    let frames = Frames { fps: plan.fps, range: last..last + 1, scale: plan.scale };
    let _footage = shot.footage(scene, &mut ready, &frames, || job.stopped())?;
    let mut out = Vec::new();
    let drawn = renderer.draw(&ready, &frames, |frame| {
        out = frame.pixels.to_vec();
        Ok(())
    });
    match (job.stopped(), drawn) {
        (true, _) => Err("The export was stopped.".into()),
        (_, Err(why)) => Err(format!("The scene “{}” could not be exported. {why}", scene.name)),
        _ => Ok(out),
    }
}

/// What to say when scenes that took over in another way begin with a cut in what was made.
pub(crate) fn only_cuts(plan: &Plan) -> Option<String> {
    plan.parts.iter().any(|part| part.begins.is_some()).then(|| {
        "Scenes that take over in another way begin with a cut here. An MP4 or another video has them.".into()
    })
}

/// Whether anything behind the frame would show.
fn see_through(frame: &Frame) -> bool {
    frame.pixels.as_chunks::<4>().0.iter().any(|pixel| pixel[3] < 255)
}

/// How large a file is, or all the files of a folder.
fn size_of(path: &Path) -> u64 {
    let Ok(about) = std::fs::metadata(path) else { return 0 };
    if !about.is_dir() {
        return about.len();
    }
    let files = std::fs::read_dir(path).into_iter().flatten().flatten();
    files.filter_map(|file| Some(file.metadata().ok()?.len())).sum()
}

fn capital(words: &str) -> String {
    let mut letters = words.chars();
    letters.next().into_iter().flat_map(char::to_uppercase).chain(letters).collect()
}

/// A title as the name of a file on any system.
fn file_name(title: &str) -> String {
    let mut name = String::new();
    for c in title.to_lowercase().chars() {
        if name.len() >= 60 {
            break;
        }
        if c.is_alphanumeric() {
            name.push(c);
        } else if !name.is_empty() && !name.ends_with('-') {
            name.push('-');
        }
    }
    let name = name.trim_end_matches('-');
    let kept = crate::tools::kept_by_windows(name);
    if name.is_empty() || kept { "clip".into() } else { name.into() }
}

/// Where the file of a finished job is.
pub fn film_file(root: &Path, film: &Film) -> PathBuf {
    root.join(&film.file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_files_for_any_system() {
        assert_eq!(file_name("Fifteen days: a story?"), "fifteen-days-a-story");
        assert_eq!(file_name("Über uns"), "über-uns");
        assert_eq!(file_name("???"), "clip");
        assert_eq!(file_name("CON"), "clip");
        assert_eq!(file_name("com1"), "clip");
    }

    #[test]
    fn names_a_file_after_what_is_in_it() {
        let clip = json!({ "version": 1, "title": "Onboarding", "scenes": [] });
        let mut contents = Contents::bare(clip_model::Clip::from_json(clip).unwrap());
        let name = |order: Value, contents: &Contents| {
            serde_json::from_value::<Order>(order).unwrap().name(contents)
        };
        let cues =
            r#"{ "version": 1, "cues": [{ "scene": "ask", "at": 0, "until": 1, "text": "A" }] }"#;
        contents.files.insert("captions/en.json".into(), cues.into());
        let srt = json!({ "captions": "srt" });
        assert_eq!(name(srt.clone(), &contents), "onboarding.mp4");
        contents.files.insert("captions/fr.json".into(), cues.into());
        assert_eq!(name(srt, &contents), "onboarding-en.mp4");
        let french = json!({ "captions": "picture", "language": "fr" });
        assert_eq!(name(french, &contents), "onboarding-fr.mp4");
        let name = |order: Value| name(order, &contents);
        assert_eq!(name(json!({})), "onboarding.mp4");
        assert_eq!(name(json!({ "format": "webm", "scene": "ask" })), "onboarding-ask.webm");
        assert_eq!(name(json!({ "format": "frames" })), "onboarding-frames");
        assert_eq!(name(json!({ "from": 2, "to": 5.5 })), "onboarding-2s-5.5s.mp4");
        assert_eq!(name(json!({ "from": 2 })), "onboarding-2s-end.mp4");
        assert_eq!(name(json!({ "format": "png", "at": 4.2004 })), "onboarding-4.2s.png");
    }
}
