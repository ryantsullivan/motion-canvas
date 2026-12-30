//! The files of a clip: `clip.json`, which says what the clip is and lists its scenes in order, and
//! the names of the files beside it. `docs/FORMAT.md` is the contract. A scene's timeline file has
//! its own format, in canvas-design. Pure Rust with no I/O or async.
//!
//! Reading is strict about what would lose work (a newer version, ids that repeat or cannot name a
//! file) and lenient about the rest: fields and values this version does not know are kept as they
//! are, and [`Clip::problems`] says what is wrong in plain sentences.

mod captions;
mod clip;
mod files;
mod published;
mod review;
mod script;
mod timing;

pub use captions::*;
pub use clip::*;
pub use files::*;
pub use published::*;
pub use review::*;
pub use script::*;
pub use timing::*;
