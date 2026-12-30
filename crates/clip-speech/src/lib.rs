//! Speech with open models that run on this machine: what is said in a recording, and a voice that reads
//! a text. The models are large, so they are not part of the plugin. [`models`] says which there are,
//! and brings one here once the person has agreed.

pub mod models;
mod sound;
mod spoken;
mod voice;
mod whisper;

pub use spoken::{Said, spoken};
pub use voice::{RATE as VOICE_RATE, Reading, Voice};
pub use whisper::{Ear, LANGUAGES, Line};

/// Why something was not done, as a sentence without its full stop. `Stopped` is the person's own wish.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Failed {
    Stopped,
    Because(String),
}

impl Failed {
    pub(crate) fn why(why: impl std::fmt::Display) -> Self {
        Self::Because(why.to_string())
    }
}
