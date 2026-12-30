//! A voice that reads English, by Kokoro. It takes sounds and not letters, so [`english`] says first how
//! the words are spoken.

mod english;
mod mend;

use std::path::Path;

use rten::{Model, ModelOptions, ValueOrView};
use rten_tensor::NdTensor;
use rten_tensor::prelude::*;

use crate::Failed;

/// Samples a second of what a voice says.
pub const RATE: u32 = 24_000;
/// How the model numbers the sounds, each at its number.
#[rustfmt::skip]
const SOUNDS: [(char, i32); 114] = [
    (';', 1), (':', 2), (',', 3), ('.', 4), ('!', 5), ('?', 6), ('—', 9), ('…', 10), ('"', 11), ('(', 12),
    (')', 13), ('“', 14), ('”', 15), (' ', 16), ('\u{303}', 17), ('ʣ', 18), ('ʥ', 19), ('ʦ', 20), ('ʨ', 21), ('ᵝ', 22),
    ('ꭧ', 23), ('A', 24), ('I', 25), ('O', 31), ('Q', 33), ('S', 35), ('T', 36), ('W', 39), ('Y', 41), ('ᵊ', 42),
    ('a', 43), ('b', 44), ('c', 45), ('d', 46), ('e', 47), ('f', 48), ('h', 50), ('i', 51), ('j', 52), ('k', 53),
    ('l', 54), ('m', 55), ('n', 56), ('o', 57), ('p', 58), ('q', 59), ('r', 60), ('s', 61), ('t', 62), ('u', 63),
    ('v', 64), ('w', 65), ('x', 66), ('y', 67), ('z', 68), ('ɑ', 69), ('ɐ', 70), ('ɒ', 71), ('æ', 72), ('β', 75),
    ('ɔ', 76), ('ɕ', 77), ('ç', 78), ('ɖ', 80), ('ð', 81), ('ʤ', 82), ('ə', 83), ('ɚ', 85), ('ɛ', 86), ('ɜ', 87),
    ('ɟ', 90), ('ɡ', 92), ('ɥ', 99), ('ɨ', 101), ('ɪ', 102), ('ʝ', 103), ('ɯ', 110), ('ɰ', 111), ('ŋ', 112), ('ɳ', 113),
    ('ɲ', 114), ('ɴ', 115), ('ø', 116), ('ɸ', 118), ('θ', 119), ('œ', 120), ('ɹ', 123), ('ɾ', 125), ('ɻ', 126), ('ʁ', 128),
    ('ɽ', 129), ('ʂ', 130), ('ʃ', 131), ('ʈ', 132), ('ʧ', 133), ('ʊ', 135), ('ʋ', 136), ('ʌ', 138), ('ɣ', 139), ('ɤ', 140),
    ('χ', 142), ('ʎ', 143), ('ʒ', 147), ('ʔ', 148), ('ˈ', 156), ('ˌ', 157), ('ː', 158), ('ʰ', 162), ('ʲ', 164), ('↓', 169),
    ('→', 171), ('↗', 172), ('↘', 173), ('ᵻ', 177),
];
/// The most sounds the model takes at once is 510. Shorter is safer, and still has whole sentences.
const MOST: usize = 380;
/// The numbers that say how a voice sounds.
const STYLE: usize = 256;
/// The quiet between two parts that are said apart, in seconds.
const BREATH: f64 = 0.25;

/// The loudest that a sample gets.
const LOUDEST: f32 = 0.95;

pub struct Voice {
    model: Model,
    /// One style for each length of what is said.
    styles: Vec<f32>,
    english: english::English,
}

/// What a voice said.
pub struct Reading {
    pub samples: Vec<f32>,
    /// Words that are in no dictionary, so they may be said wrong.
    pub unsure: Vec<String>,
}

impl Voice {
    pub fn open(model: &Path, style: &Path) -> Result<Self, Failed> {
        let bytes = std::fs::read(style).map_err(Failed::why)?;
        let styles: Vec<f32> = bytes.as_chunks().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
        if styles.len() < STYLE {
            return Err(Failed::why("the file of the voice is empty"));
        }
        // With both, rten 0.28 works out a wrong shape in this model and then refuses to run it.
        let mut options = ModelOptions::with_all_ops();
        // Its newer name takes a type that rten does not export.
        #[expect(deprecated)]
        options.enable_shape_inference(false);
        let mut file = std::fs::read(model).map_err(Failed::why)?;
        mend::mend(&mut file);
        let model = options.load(file).map_err(Failed::why)?;
        Ok(Self { model, styles, english: english::English::default() })
    }

    /// Whether there is a word in a text that it can say.
    pub fn can_say(&self, text: &str) -> bool {
        let (parts, _) = self.english.parts(text, MOST);
        parts.iter().any(|part| part.chars().any(char::is_alphabetic))
    }

    /// Read a text aloud. `go_on` gets the part that is done, and says whether to go on.
    pub fn read(
        &self,
        text: &str,
        speed: f32,
        go_on: &mut dyn FnMut(f64) -> bool,
    ) -> Result<Reading, Failed> {
        let (parts, unsure) = self.english.parts(text, MOST);
        let mut samples = Vec::new();
        for (n, part) in parts.iter().enumerate() {
            if !go_on(n as f64 / parts.len() as f64) {
                return Err(Failed::Stopped);
            }
            if n > 0 {
                samples.resize(samples.len() + (BREATH * f64::from(RATE)) as usize, 0.0);
            }
            samples.extend(self.say(part, speed)?);
        }
        without_ringing(&mut samples);
        // Now and then a syllable comes out louder than a file can hold.
        let peak = samples.iter().fold(0.0f32, |most, s| most.max(s.abs()));
        if peak > LOUDEST {
            samples.iter_mut().for_each(|s| *s *= LOUDEST / peak);
        }
        Ok(Reading { samples, unsure })
    }

    fn say(&self, sounds: &str, speed: f32) -> Result<Vec<f32>, Failed> {
        let number = |c| SOUNDS.iter().find(|(sound, _)| *sound == c).map(|(_, number)| *number);
        let said: Vec<i32> = sounds.chars().filter_map(number).collect();
        if said.is_empty() {
            return Ok(Vec::new());
        }
        let row = said.len().min(self.styles.len() / STYLE) - 1;
        let style = self.styles[row * STYLE..][..STYLE].to_vec();
        let ids: Vec<i32> = [0].into_iter().chain(said).chain([0]).collect();
        let input = |name| self.model.node_id(name).map_err(Failed::why);
        let inputs: Vec<(_, ValueOrView)> = vec![
            (input("input_ids")?, NdTensor::from_data([1, ids.len()], ids).into()),
            (input("style")?, NdTensor::from_data([1, STYLE], style).into()),
            (input("speed")?, NdTensor::from_data([1], vec![speed]).into()),
        ];
        let answer = self.model.run(inputs, &self.model.output_ids()[..1], None);
        let wave = answer.map_err(Failed::why)?.pop().and_then(|it| it.into_tensor::<f32>());
        Ok(wave.ok_or_else(|| Failed::why("the model gave no sound"))?.to_vec())
    }
}

/// Take out what is left of the two tones that the model itself adds, since it makes its sound in steps of
/// five samples. Only about 20 Hz go with each, which nobody misses in a voice.
fn without_ringing(samples: &mut [f32]) {
    const NARROW: f64 = 0.997;
    for part in [1.0, 2.0] {
        let turn = 2.0 * (std::f64::consts::TAU * part / 5.0).cos();
        // The last two samples as they came, and as they went.
        let (mut came, mut went) = ([0.0; 2], [0.0; 2]);
        for sample in samples.iter_mut() {
            let now = f64::from(*sample);
            let out = now - turn * came[0] + came[1] + NARROW * turn * went[0]
                - NARROW * NARROW * went[1];
            came = [now, came[0]];
            went = [out, went[0]];
            *sample = out as f32;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_out_the_ringing_and_leaves_the_voice() {
        let left = |hz: f64| {
            let turn = std::f64::consts::TAU * hz / f64::from(RATE);
            let wave = |n: usize| (turn * n as f64).sin() as f32;
            let mut samples: Vec<f32> = (0..RATE as usize).map(wave).collect();
            without_ringing(&mut samples);
            samples[12_000..].iter().fold(0.0f32, |most, s| most.max(s.abs()))
        };
        assert!(left(4800.0) < 0.001 && left(9600.0) < 0.001);
        for hz in [100.0, 1000.0, 4600.0, 5000.0, 9000.0] {
            assert!((left(hz) - 1.0).abs() < 0.03, "{hz}: {}", left(hz));
        }
    }
}
