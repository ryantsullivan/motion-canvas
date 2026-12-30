//! The motion module of the canvas engine: clips as live documents, and Claude's tools for them.
//! `docs/ARCHITECTURE.md` explains how the parts fit and `docs/FORMAT.md` is the contract for the
//! files and the live document.

mod begins;
mod bind;
pub mod captions;
pub mod check;
mod code;
mod cost;
pub mod data;
mod deck;
pub mod diagram;
mod edit_list;
mod edits;
mod embed;
mod export;
mod files;
mod film;
pub mod footage;
mod framing;
pub mod history;
pub mod hooks;
pub mod kit;
pub mod legible;
mod letters;
pub mod live;

pub mod lottie_file;
pub mod machine;
pub mod media;
mod merge;
mod module;
mod numbers;
mod own_colors;
pub mod pace;
mod parts;
mod pictures;
pub mod presence;
pub mod publish;
mod routes;
pub mod rows;
pub mod scene;
mod script;
mod sheets;
mod slide_title;
pub mod sound;
pub mod speech;
mod still;
pub mod store;
pub mod style;
mod suggest;
mod talk;
pub mod templates;
pub mod text;
pub mod timeline;
pub mod tools;
mod web_page;

pub use module::{KIND, MotionModule};

/// What Claude is told when it connects.
pub const INSTRUCTIONS: &str = "\
motion-canvas makes short animated clips with the person. A clip is a folder with a clip.json, one \
TSX file per scene for what is on the frame, and one timeline file per scene for when things move. \
Make one with new_clip, from a claim and a storyboard of scenes, give the person its link at once, and \
then write one scene after another with write_scene, so that they see the clip grow. Or start from one of \
the templates that new_clip names, and rewrite its scenes, since what they say is made up. A scene draws SVG \
with colours and fonts from `@kit`. Numbers come from rows: put them into the clip with bind_data, which \
also draws the chart, and run check before the person sees a clip with numbers. Check a scene with look. Read the outline first, and one scene's \
code only when you need it. The person changes the clip too, so never write a scene over from memory: \
use set_text, set_timing or edits. Never write timing into a scene's code. What is said \
aloud goes into set_script, and set_audio adds music and effects without any file. Bring the person's own \
videos and photos in with import_media, and write captions with set_captions, or with \
caption_recordings from what is said in them. The person can record the screen, the camera or both in \
the canvas. Never download a model before the person has agreed to it. \
Once the person has changed the clip, your changes wait for them as suggestions: give each a `reason`. \
When a comment wakes you, read it with get_feedback, make the change with its `thread`, and reply there.";
