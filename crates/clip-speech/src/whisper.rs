//! What is said in a recording, by OpenAI's Whisper: an encoder that listens to 30 seconds at a time, and
//! a decoder that writes down one piece of a word after another, with the times in between.

use std::io::Read;
use std::path::Path;

use flate2::Compression;
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use rten::{Model, ModelOptions, NodeId, Value, ValueOrView};
use rten_tensor::prelude::*;
use rten_tensor::{NdTensor, Tensor};
use serde::{Deserialize, Serialize};

use crate::Failed;
use crate::sound::{BANDS, Bands, RATE, for_whisper};

/// The pieces of words by number: the length of each and its bytes, packed. From OpenAI's Whisper.
const WORDS: &[u8] = include_bytes!("../data/whisper-words.z");

/// The languages in the order of their numbers.
#[rustfmt::skip]
pub const LANGUAGES: [&str; 99] = [
    "en", "zh", "de", "es", "ru", "ko", "fr", "ja", "pt", "tr", "pl", "ca", "nl", "ar", "sv", "it", "id",
    "hi", "fi", "vi", "he", "uk", "el", "ms", "cs", "ro", "da", "hu", "ta", "no", "th", "ur", "hr", "bg",
    "lt", "la", "mi", "ml", "cy", "sk", "te", "fa", "lv", "bn", "sr", "az", "sl", "kn", "et", "mk", "br",
    "eu", "is", "hy", "ne", "mn", "bs", "kk", "sq", "sw", "gl", "mr", "pa", "si", "km", "sn", "yo", "so",
    "af", "oc", "ka", "be", "tg", "sd", "gu", "am", "yi", "lo", "uz", "fo", "ht", "ps", "tk", "nn", "mt",
    "sa", "lb", "my", "bo", "tl", "mg", "as", "tt", "haw", "ln", "ha", "ba", "jw", "su",
];

const END: usize = 50257;
const START: usize = 50258;
const FIRST_LANGUAGE: usize = 50259;
const TRANSCRIBE: usize = 50359;
const NO_SPEECH: usize = 50362;
const NO_TIMES: usize = 50363;
/// Each number from here on is a time, two hundredths of a second after the one before.
const TIMES: usize = 50364;
const TICK: f64 = 0.02;
/// Notes, brackets and the like, which are not words that somebody says, and the start of a task.
#[rustfmt::skip]
const NOT_SAID: [usize; 88] = [
    1, 2, 7, 8, 9, 10, 14, 25, 26, 27, 28, 29, 31, 58, 59, 60, 61, 62, 63, 90, 91, 92, 93, 359, 503, 522,
    542, 873, 893, 902, 918, 922, 931, 1350, 1853, 1982, 2460, 2627, 3246, 3253, 3268, 3536, 3846, 3961,
    4183, 4667, 6585, 6647, 7273, 9061, 9383, 10428, 10929, 11938, 12033, 12331, 12562, 13793, 14157,
    14635, 15265, 15618, 16553, 16604, 18362, 18956, 20075, 21675, 22520, 26130, 26161, 26435, 28279,
    29464, 31650, 32302, 32470, 36865, 42863, 47425, 49870, 50254, 50258, 50358, 50359, 50360, 50361,
    50362,
];

/// What is listened to at once, in samples and in seconds.
const WINDOW: usize = 30 * RATE;
/// The most pieces of words in one window.
const MOST: usize = 224;
/// The latest that the first words of a window can start, in ticks. What is quiet is passed over before.
const LATEST_START: usize = 50;

/// Above this, it is likely that nobody speaks.
const SILENT: f32 = 0.6;
/// Below this, it is so unsure of its words that they are made up where nobody seems to speak.
const UNSURE: f64 = -0.75;

/// Something that is said, by its time in the recording.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Line {
    pub at: f64,
    pub until: f64,
    pub text: String,
}

/// The model, ready to listen.
pub struct Ear {
    encoder: Model,
    decoder: Model,
    words: Vec<Vec<u8>>,
    bands: Bands,
}

struct Written {
    tokens: Vec<usize>,
    /// How sure it was of a piece on average, as a logarithm.
    sure: f64,
    /// How likely it is that nobody speaks.
    silence: f64,
}

/// What the decoder remembers of the window and of what it wrote.
#[derive(Default)]
struct Memory {
    /// The values that go back in, by the input they are for.
    own: Vec<(NodeId, Value)>,
    /// What it made of the encoder's answer, which stays as it is.
    heard: Vec<(NodeId, Value)>,
}

impl Ear {
    pub fn open(encoder: &Path, decoder: &Path) -> Result<Self, Failed> {
        let load = |file: &Path| {
            // Ten minutes are heard one window after another, so what is prepared once is used often.
            let mut options = ModelOptions::with_all_ops();
            options.prepack_weights(true).load_file(file).map_err(Failed::why)
        };
        Ok(Self {
            encoder: load(encoder)?,
            decoder: load(decoder)?,
            words: words(),
            bands: Bands::default(),
        })
    }

    /// What is said in a recording, given as the mixer has it: stereo, 48,000 samples a second. `language`
    /// is one of [`LANGUAGES`], or the one that is heard. `go_on` gets the part that is done, and says
    /// whether to go on.
    pub fn hear(
        &self,
        samples: &[[f32; 2]],
        language: Option<&str>,
        go_on: &mut dyn FnMut(f64) -> bool,
    ) -> Result<(String, Vec<Line>), Failed> {
        let samples = for_whisper(samples);
        let mut language = language.and_then(|it| LANGUAGES.iter().position(|l| *l == it));
        let voices = without_rumble(&samples);
        let quiet = quiet(&voices);
        let mut lines: Vec<Line> = Vec::new();
        let mut at = 0;
        while let Some(from) = next_sound(&voices, at, quiet) {
            at = from;
            if !go_on(at as f64 / samples.len() as f64) {
                return Err(Failed::Stopped);
            }
            let end = samples.len().min(at + WINDOW);
            let heard = self.encode(&samples[at..end])?;
            let mut go_on = || go_on(at as f64 / samples.len() as f64);
            let (spoken, written) = match language {
                Some(language) => (language, self.write_well(&heard, language, &mut go_on)?),
                None => self.write_in_its_language(&heard, &mut go_on)?,
            };
            let long = (end - at) as f64 / RATE as f64;
            let nobody = written.silence > f64::from(SILENT) && written.sure < UNSURE;
            let (mut said, mut until) = match nobody || self.goes_round(&written) {
                true => (Vec::new(), long),
                false => self.lines(&written.tokens, long),
            };
            // Music or noise before somebody speaks says nothing about the language.
            if !said.is_empty() {
                language = Some(spoken);
            }
            for line in &mut said {
                tighten(line, &voices[at..end], quiet);
            }
            if let Some(soon) = said.last_mut().and_then(too_slow) {
                until = soon;
            }
            let start = at as f64 / RATE as f64;
            lines.extend(said.into_iter().map(|line| Line {
                at: start + line.at,
                until: start + line.until,
                text: line.text,
            }));
            // It always gets on, whatever the model says.
            at += ((until * RATE as f64) as usize).max(RATE / 2);
        }
        Ok((LANGUAGES[language.unwrap_or(0)].to_string(), lines))
    }

    /// What the encoder makes of up to 30 seconds.
    fn encode(&self, samples: &[f32]) -> Result<Value, Failed> {
        let columns = WINDOW / crate::sound::HOP;
        let picture = NdTensor::from_data([1, BANDS, columns], self.bands.of(samples, columns));
        self.encoder.run_one(picture.into(), None).map_err(Failed::why)
    }

    /// The languages that may be spoken, the likeliest first.
    fn languages(&self, heard: &Value) -> Result<Vec<usize>, Failed> {
        let (said, _) = self.step(heard, &[START], None)?;
        let last = &said[said.len() - 1];
        // Over music, some language always seems to fit, so there is no point in looking for it.
        let nobody = likely(last)[NO_SPEECH].exp() > SILENT;
        let mut all = may_be(&likely(&last[FIRST_LANGUAGE..FIRST_LANGUAGE + LANGUAGES.len()]));
        all.truncate(if nobody { 1 } else { 3 });
        Ok(all)
    }

    /// Write down a window in the language that fits it best. With an accent, the likeliest language is
    /// often another one, and what it then writes is made up. That shows in how sure it is.
    fn write_in_its_language(
        &self,
        heard: &Value,
        go_on: &mut dyn FnMut() -> bool,
    ) -> Result<(usize, Written), Failed> {
        let mut best: Option<(usize, Written)> = None;
        for language in self.languages(heard)? {
            let written = self.write_well(heard, language, go_on)?;
            let worth = |it: &Written| if self.goes_round(it) { f64::MIN } else { it.sure };
            if best.as_ref().is_none_or(|(_, best)| worth(&written) > worth(best)) {
                best = Some((language, written));
            }
        }
        best.ok_or_else(|| Failed::why("the model gave no answer"))
    }

    /// Write down a window, and once more when it went round in circles.
    fn write_well(
        &self,
        heard: &Value,
        language: usize,
        go_on: &mut dyn FnMut() -> bool,
    ) -> Result<Written, Failed> {
        let written = self.write(heard, language, false, go_on)?;
        match self.goes_round(&written) {
            true => self.write(heard, language, true, go_on),
            false => Ok(written),
        }
    }

    /// Give the decoder the next pieces, and get how likely each piece is after each of them.
    fn step(
        &self,
        heard: &Value,
        tokens: &[usize],
        memory: Option<Memory>,
    ) -> Result<(Vec<Vec<f32>>, Memory), Failed> {
        let model = &self.decoder;
        let name = |id: NodeId| model.node_info(id).and_then(|info| info.name()).unwrap_or("");
        let first = memory.is_none();
        let Memory { own, heard: kept } = memory.unwrap_or_default();
        let mut inputs: Vec<(NodeId, ValueOrView)> = Vec::new();
        let ids: Vec<i32> = tokens.iter().map(|&token| token as i32).collect();
        for &id in model.input_ids() {
            match name(id) {
                "input_ids" => {
                    let ids = NdTensor::from_data([1, ids.len()], ids.clone());
                    inputs.push((id, ids.into()));
                }
                "encoder_hidden_states" => inputs.push((id, heard.as_view().into())),
                "use_cache_branch" => {
                    inputs.push((id, NdTensor::from_data([1], vec![i32::from(!first)]).into()));
                }
                // There is nothing to remember at first, but the model wants something in its place.
                past if first && past.starts_with("past_key_values") => {
                    let shape = model.node_info(id).and_then(|info| info.shape());
                    let sizes: Vec<usize> = shape
                        .into_iter()
                        .flatten()
                        .map(|side| match side {
                            rten::Dimension::Fixed(n) => n,
                            rten::Dimension::Symbolic(_) => 1,
                        })
                        .collect();
                    inputs.push((id, Tensor::<f32>::zeros(&sizes).into()));
                }
                _ => {}
            }
        }
        inputs.extend(own.into_iter().map(|(id, value)| (id, value.into())));
        inputs.extend(kept.iter().map(|(id, value)| (*id, value.as_view().into())));

        let mut wanted = vec![model.node_id("logits").map_err(Failed::why)?];
        let mut into = Vec::new();
        for &id in model.output_ids() {
            let Some(rest) = name(id).strip_prefix("present") else { continue };
            // After the first step, the model has nothing new to say about the window.
            if first || rest.contains(".decoder.") {
                wanted.push(id);
                let input =
                    model.node_id(&format!("past_key_values{rest}")).map_err(Failed::why)?;
                into.push((input, rest.contains(".decoder.")));
            }
        }
        let mut answer = model.run(inputs, &wanted, None).map_err(Failed::why)?.into_iter();
        let logits = answer.next().and_then(|it| it.into_tensor::<f32>());
        let logits = logits.ok_or_else(|| Failed::why("the model gave no answer"))?;
        let mut memory = Memory { own: Vec::new(), heard: kept };
        for ((input, is_own), value) in into.into_iter().zip(answer) {
            if is_own { &mut memory.own } else { &mut memory.heard }.push((input, value));
        }
        let size = logits.size(logits.ndim() - 1);
        let all = logits.to_vec();
        if size < TIMES || all.len() != size * tokens.len() {
            return Err(Failed::why("the model is not one of Whisper's for all languages"));
        }
        Ok((all.chunks(size).map(<[f32]>::to_vec).collect(), memory))
    }

    /// Write down a window, always the likeliest piece next. `anew` never lets five pieces in a row come
    /// back, for when it goes round in circles.
    fn write(
        &self,
        heard: &Value,
        language: usize,
        anew: bool,
        go_on: &mut dyn FnMut() -> bool,
    ) -> Result<Written, Failed> {
        let begin = [START, FIRST_LANGUAGE + language, TRANSCRIBE];
        let (mut said, mut memory) = self.step(heard, &begin, None)?;
        let silence = f64::from(likely(&said[0])[NO_SPEECH].exp());
        let mut tokens: Vec<usize> = Vec::new();
        let mut sure = 0.0;
        while tokens.len() < MOST {
            let mut next = said.pop().unwrap_or_default();
            rules(&mut next, &tokens, anew);
            let next = likely(&next);
            let best = (0..next.len()).max_by(|a, b| next[*a].total_cmp(&next[*b])).unwrap_or(END);
            sure += f64::from(next[best]);
            if best == END {
                break;
            }
            tokens.push(best);
            if tokens.len().is_multiple_of(16) && !go_on() {
                return Err(Failed::Stopped);
            }
            (said, memory) = self.step(heard, &[best], Some(memory))?;
        }
        let sure = sure / (tokens.len() + 1) as f64;
        Ok(Written { tokens, sure, silence })
    }

    fn text(&self, tokens: &[usize]) -> String {
        let pieces = tokens.iter().filter_map(|&token| self.words.get(token));
        let bytes: Vec<u8> = pieces.flatten().copied().collect();
        String::from_utf8_lossy(&bytes).trim().replace(char::REPLACEMENT_CHARACTER, "")
    }

    /// Whether it wrote the same words again and again, which packs far better than what people say.
    fn goes_round(&self, written: &Written) -> bool {
        let text = self.text(&written.tokens);
        let mut packed = ZlibEncoder::new(Vec::new(), Compression::default());
        let packed = std::io::Write::write_all(&mut packed, text.as_bytes())
            .and_then(|()| packed.finish())
            .map_or(usize::MAX, |packed| packed.len());
        text.len() as f64 / packed as f64 > 2.4
    }

    /// The lines of a window that is `long` seconds, by their times in it, and where to listen on. Words
    /// that the end of the window cuts off are left for the next one.
    fn lines(&self, tokens: &[usize], long: f64) -> (Vec<Line>, f64) {
        let mut out: Vec<Line> = Vec::new();
        let (mut from, mut words) = (0.0, Vec::new());
        for &token in tokens {
            if token < TIMES {
                words.push(token);
                continue;
            }
            let time = ((token - TIMES) as f64 * TICK).min(long);
            let text = self.text(&std::mem::take(&mut words));
            if !text.is_empty() && time > from {
                out.push(Line { at: from, until: time, text });
            }
            from = time;
        }
        let rest = self.text(&words);
        let until = match out.last() {
            // It ends with the time where more begins that it did not write down, so that comes next.
            _ if from > 0.0 && more_begins(tokens) => from,
            _ if rest.is_empty() && tokens.len() < MOST => long,
            Some(last) if from > 0.0 => last.until,
            // It never came to a second time.
            _ => {
                if !rest.is_empty() && long > from {
                    out.push(Line { at: from, until: long, text: rest });
                }
                long
            }
        };
        (out, until)
    }
}

/// Whether what was written ends with two times: where a line ends, and where one begins that the end of the
/// window cuts off.
fn more_begins(tokens: &[usize]) -> bool {
    matches!(tokens, [.., last, end] if *last >= TIMES && *end >= TIMES)
}

fn words() -> Vec<Vec<u8>> {
    let mut all = Vec::new();
    ZlibDecoder::new(WORDS).read_to_end(&mut all).expect("it was packed whole");
    let mut out = Vec::new();
    let mut rest = &all[..];
    while let Some((&long, after)) = rest.split_first() {
        let (word, after) = after.split_at(usize::from(long));
        out.push(word.to_vec());
        rest = after;
    }
    out
}

/// The languages worth a try, the likeliest first: up to three, and only one where there is no doubt.
fn may_be(likely: &[f32]) -> Vec<usize> {
    let mut all: Vec<usize> = (0..likely.len()).collect();
    all.sort_by(|a, b| likely[*b].total_cmp(&likely[*a]));
    let doubt = all.first().is_some_and(|first| likely[*first].exp() < 0.9);
    let few = if doubt { 3 } else { 1 };
    all.into_iter()
        .take(few)
        .enumerate()
        .filter(|(n, it)| *n == 0 || likely[*it].exp() > 0.03)
        .map(|(_, it)| it)
        .collect()
}

/// How likely each is, as logarithms.
fn likely(scores: &[f32]) -> Vec<f32> {
    let most = scores.iter().fold(f32::NEG_INFINITY, |most, x| most.max(*x));
    let sum: f32 = scores.iter().map(|x| (x - most).exp()).sum();
    scores.iter().map(|x| x - most - sum.ln()).collect()
}

/// What cannot come next, as OpenAI's own program has it: times are in order and in pairs, one where words
/// end and one where the next begin, and some pieces are never said.
fn rules(next: &mut [f32], tokens: &[usize], anew: bool) {
    const NEVER: f32 = f32::NEG_INFINITY;
    for token in NOT_SAID.into_iter().chain(FIRST_LANGUAGE..=NO_TIMES) {
        next[token] = NEVER;
    }
    let time = |token: Option<&usize>| token.is_some_and(|token| *token >= TIMES);
    let last = time(tokens.last());
    // The first of all counts as the second of a pair.
    let before = tokens.len() < 2 || time(tokens.get(tokens.len() - 2));
    match last {
        true if before => next[TIMES..].fill(NEVER),
        true => next[..END].fill(NEVER),
        false => {}
    }
    if let Some(latest) = tokens.iter().rfind(|token| **token >= TIMES) {
        let least = if last && !before { *latest } else { latest + 1 };
        let least = least.min(next.len());
        next[TIMES..least].fill(NEVER);
    }
    if tokens.is_empty() {
        next[..TIMES].fill(NEVER);
        next[TIMES + LATEST_START + 1..].fill(NEVER);
    }
    if anew && tokens.len() >= 5 {
        let four = &tokens[tokens.len() - 4..];
        for again in tokens.windows(5).filter(|five| &five[..4] == four) {
            if again[4] < END {
                next[again[4]] = NEVER;
            }
        }
    }
    // Times together can be likelier than any one word.
    let known = likely(next);
    let times: f32 = known[TIMES..].iter().map(|x| x.exp()).sum();
    let word = known[..TIMES].iter().fold(NEVER, |most, x| most.max(*x));
    if times.ln() > word {
        next[..TIMES].fill(NEVER);
    }
}

/// How loud a tenth of a second is.
fn loudness(samples: &[f32]) -> f32 {
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len().max(1) as f32).sqrt()
}

/// The samples without what is below any voice, such as rumble, hum and an offset of the microphone, which
/// can be louder than a quiet voice.
fn without_rumble(samples: &[f32]) -> Vec<f32> {
    let keep = 1.0 - 2.0 * std::f32::consts::PI * 100.0 / RATE as f32;
    let (mut before, mut out) = (samples.first().copied().unwrap_or(0.0), 0.0);
    let next = |&sample: &f32| {
        out = keep * (out + sample - before);
        before = sample;
        out
    };
    samples.iter().map(next).collect()
}

/// What is as quiet as this is no speech in this recording: far below the voice, or little more than what
/// is always there, such as a fan.
fn quiet(samples: &[f32]) -> f32 {
    let mut all: Vec<f32> = samples.chunks(RATE / 10).map(loudness).collect();
    all.sort_by(f32::total_cmp);
    let of = |part: usize| all.get(all.len() * part / 100).copied().unwrap_or(0.0);
    let (always, loud) = (of(10), of(95));
    (always * 2.0).clamp(loud * 0.03, loud * 0.1).max(0.001)
}

/// Take the quiet out of both ends of a line. The model likes to begin the first line where the window
/// begins, however late somebody speaks.
fn tighten(line: &mut Line, window: &[f32], quiet: f32) {
    let sample = |time: f64| ((time * RATE as f64) as usize).min(window.len());
    let from = sample(line.at);
    let parts = window[from..sample(line.until).max(from)].chunks(RATE / 10);
    let loud: Vec<bool> = parts.map(|part| loudness(part) > quiet).collect();
    let first = loud.iter().position(|it| *it);
    let Some((first, last)) = first.zip(loud.iter().rposition(|it| *it)) else { return };
    // Short pauses are part of how somebody speaks.
    let at = line.at;
    if first > 5 {
        line.at = at + (first - 2) as f64 / 10.0;
    }
    if loud.len() - last > 5 {
        line.until = at + (last + 3) as f64 / 10.0;
    }
}

/// Where to listen on after a line that is far too long for its few words: the model lost the thread, and
/// more is said in that time. The line gets the time that its words take.
fn too_slow(line: &mut Line) -> Option<f64> {
    let (long, letters) = (line.until - line.at, line.text.chars().count() as f64);
    if long < 8.0 || letters / long > 2.0 {
        return None;
    }
    line.until = line.at + (letters / 8.0).max(1.0);
    Some(line.until)
}

/// Where something is heard next, with a little of what is before it. Where nobody speaks, the model
/// makes up words.
fn next_sound(samples: &[f32], at: usize, quiet: f32) -> Option<usize> {
    let rest = samples.get(at..)?;
    let first = rest.chunks(RATE / 10).position(|part| loudness(part) > quiet)?;
    // Less than two tenths of a second is a click.
    let from = at + (first * RATE / 10).saturating_sub(RATE / 5);
    (samples.len() - at - first * RATE / 10 > RATE / 5).then_some(from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(at: f64, until: f64, text: &str) -> Line {
        Line { at, until, text: text.into() }
    }

    /// Seconds of a voice, or of quiet.
    fn sound(parts: &[(f64, bool)]) -> Vec<f32> {
        let mut out = Vec::new();
        for &(long, voice) in parts {
            let loud = if voice { 0.2 } else { 0.0005 };
            let wave = |n: usize| (n as f32 * 0.2).sin() * loud;
            out.extend((0..(long * RATE as f64) as usize).map(wave));
        }
        out
    }

    #[test]
    fn listens_on_where_a_line_was_cut_off() {
        assert!(more_begins(&[TIMES, 400, 500, TIMES + 300, TIMES + 310]));
        // With one time at the end, nothing more is said in the window.
        assert!(!more_begins(&[TIMES, 400, 500, TIMES + 300]));
        assert!(!more_begins(&[]));
    }

    #[test]
    fn tries_more_languages_only_in_doubt() {
        let of = |parts: &[f32]| may_be(&parts.iter().map(|part| part.ln()).collect::<Vec<_>>());
        assert_eq!(of(&[0.02, 0.95, 0.03]), [1]);
        assert_eq!(of(&[0.3, 0.6, 0.01, 0.09]), [1, 0, 3]);
        assert_eq!(of(&[0.02, 0.8, 0.02, 0.16]), [1, 3]);
    }

    #[test]
    fn a_line_begins_and_ends_with_the_voice() {
        let samples = sound(&[(10.0, false), (3.0, true), (5.0, false)]);
        let quiet = quiet(&samples);
        let mut late = line(0.0, 18.0, "Somebody speaks late.");
        tighten(&mut late, &samples, quiet);
        assert!((late.at - 9.8).abs() < 0.11 && (late.until - 13.2).abs() < 0.11, "{late:?}");
        let mut close = line(9.8, 13.2, "Somebody speaks late.");
        tighten(&mut close, &samples, quiet);
        assert_eq!(close, line(9.8, 13.2, "Somebody speaks late."));
        // Rumble and an offset are not a voice.
        let low = |n: usize| 0.3 + (n as f32 * 0.004).sin() * 0.05;
        let rumble: Vec<f32> = samples.iter().enumerate().map(|(n, s)| s + low(n)).collect();
        let clean = without_rumble(&rumble);
        let first = next_sound(&clean, 0, super::quiet(&clean)).unwrap();
        assert!((first as f64 / RATE as f64 - 9.8).abs() < 0.11);
    }

    #[test]
    fn a_line_far_too_long_for_its_words_is_heard_again() {
        let mut lost = line(3.0, 19.0, "of saline waters");
        assert_eq!(too_slow(&mut lost), Some(5.0));
        assert_eq!(lost.until, 5.0);
        assert_eq!(too_slow(&mut line(3.0, 9.0, "Yes.")), None);
        let slow = "A slow line that still has enough words in it.";
        assert_eq!(too_slow(&mut line(0.0, 12.0, slow)), None);
    }
}
