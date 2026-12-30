//! From the samples of a recording to the picture of its sound that Whisper reads: how loud each of 80
//! bands of pitch is, 100 times a second.

use std::f32::consts::PI;
use std::sync::Arc;

use rustfft::num_complex::Complex;
use rustfft::{Fft, FftPlanner};

/// Samples a second that Whisper takes.
pub const RATE: usize = 16_000;
pub const BANDS: usize = 80;
/// Samples between two columns of the picture, so 100 a second.
pub const HOP: usize = 160;
const WINDOW: usize = 400;

/// Samples at 48,000 a second in stereo, as the mixer has them, as one channel at [`RATE`].
pub fn for_whisper(samples: &[[f32; 2]]) -> Vec<f32> {
    // What is above half the new rate would come back as another pitch, so it is taken out first.
    const REACH: i32 = 24;
    let tap = |n: i32| {
        let x = n as f32 / 3.0;
        let sinc = if n == 0 { 1.0 } else { (PI * x).sin() / (PI * x) };
        let hann = 0.5 + 0.5 * (PI * n as f32 / (REACH + 1) as f32).cos();
        sinc * hann
    };
    let taps: Vec<f32> = (-REACH..=REACH).map(tap).collect();
    let sum: f32 = taps.iter().sum();
    // A broken file can hold samples that are no numbers, and one of those would spread to all the rest.
    let whole = |s: f32| if s.is_finite() { s } else { 0.0 };
    let mono: Vec<f32> = samples.iter().map(|[l, r]| whole((l + r) / 2.0)).collect();
    let at = |middle: usize| {
        let near = taps.iter().enumerate().map(|(i, tap)| {
            let from = middle as i64 + i as i64 - i64::from(REACH);
            usize::try_from(from).ok().and_then(|n| mono.get(n)).map_or(0.0, |s| s * tap)
        });
        near.sum::<f32>() / sum
    };
    (0..mono.len()).step_by(3).map(at).collect()
}

pub struct Bands {
    fft: Arc<dyn Fft<f32>>,
    window: Vec<f32>,
    /// For each band, its first bin and how much of that and each later one it takes.
    filters: Vec<(usize, Vec<f32>)>,
}

impl Default for Bands {
    fn default() -> Self {
        let window = |n| 0.5 - 0.5 * (2.0 * PI * n as f32 / WINDOW as f32).cos();
        Self {
            fft: FftPlanner::new().plan_fft_forward(WINDOW),
            window: (0..WINDOW).map(window).collect(),
            filters: filters(),
        }
    }
}

/// Triangles that are evenly apart as an ear hears pitch, each with the same area.
fn filters() -> Vec<(usize, Vec<f32>)> {
    // Even steps up to 1000 Hz, and even ratios above.
    let step = 200.0 / 3.0;
    let ratio = 6.4f64.ln() / 27.0;
    let pitch = |hz: f64| if hz < 1000.0 { hz / step } else { 15.0 + (hz / 1000.0).ln() / ratio };
    let hz = |mel: f64| if mel < 15.0 { mel * step } else { 1000.0 * ((mel - 15.0) * ratio).exp() };
    let most = pitch(RATE as f64 / 2.0);
    let edge = |n: usize| hz(most * n as f64 / (BANDS + 1) as f64);
    let bin = RATE as f64 / WINDOW as f64;
    let band = |n: usize| {
        let (low, middle, high) = (edge(n), edge(n + 1), edge(n + 2));
        let first = (low / bin).ceil() as usize;
        let bins = first..=((high / bin).floor() as usize).min(WINDOW / 2);
        let weigh = |k: usize| {
            let f = k as f64 * bin;
            let part = ((f - low) / (middle - low)).min((high - f) / (high - middle)).max(0.0);
            (part * 2.0 / (high - low)) as f32
        };
        (first, bins.map(weigh).collect())
    };
    (0..BANDS).map(band).collect()
}

impl Bands {
    /// The picture of `columns` hundredths of a second, band after band. After the end of the samples there
    /// is silence.
    pub fn of(&self, samples: &[f32], columns: usize) -> Vec<f32> {
        let mut out = vec![0.0f32; BANDS * columns];
        // The first window looks back before the start, where the sound is mirrored.
        let sample = |at: i64| {
            let at = at.unsigned_abs() as usize;
            samples.get(at).copied().unwrap_or(0.0)
        };
        let mut wave = vec![Complex::default(); WINDOW];
        for column in 0..columns {
            let start = (column * HOP) as i64 - (WINDOW / 2) as i64;
            for (n, value) in wave.iter_mut().enumerate() {
                *value = Complex::new(sample(start + n as i64) * self.window[n], 0.0);
            }
            self.fft.process(&mut wave);
            for (band, (first, weights)) in self.filters.iter().enumerate() {
                let bins = wave[*first..].iter().zip(weights);
                let loud: f32 = bins.map(|(bin, weight)| bin.norm_sqr() * weight).sum();
                out[band * columns + column] = loud.max(1e-10).log10();
            }
        }
        let loudest = out.iter().fold(f32::MIN, |most, x| most.max(*x));
        for x in &mut out {
            *x = (x.max(loudest - 8.0) + 4.0) / 4.0;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_speech_and_takes_out_what_the_new_rate_cannot_hold() {
        let tone = |hz: f32| -> Vec<[f32; 2]> {
            (0..48_000).map(|n| [(2.0 * PI * hz * n as f32 / 48_000.0).sin(); 2]).collect()
        };
        let loud = |hz: f32| {
            let out = for_whisper(&tone(hz));
            assert_eq!(out.len(), 16_000);
            out[1000..15_000].iter().fold(0.0f32, |most, s| most.max(s.abs()))
        };
        assert!((loud(1000.0) - 1.0).abs() < 0.02);
        assert!(loud(12_000.0) < 0.02);
        let broken = [[f32::NAN; 2], [f32::INFINITY, f32::NEG_INFINITY], [0.5; 2]];
        assert!(for_whisper(&broken).iter().all(|s| s.is_finite()));
    }

    #[test]
    fn hears_a_tone_in_its_band() {
        let tone: Vec<f32> =
            (0..RATE).map(|n| (2.0 * PI * 440.0 * n as f32 / RATE as f32).sin()).collect();
        let picture = Bands::default().of(&tone, 100);
        let loudest =
            (0..BANDS).max_by(|a, b| picture[a * 100 + 50].total_cmp(&picture[b * 100 + 50]));
        // The bands are 37 Hz apart down there: 440 Hz is in the middle of the twelfth.
        assert_eq!(loudest, Some(11));
        // Nothing is more than 8 powers of ten below the loudest.
        let least = picture.iter().fold(f32::MAX, |least, x| least.min(*x));
        let most = picture.iter().fold(f32::MIN, |most, x| most.max(*x));
        assert!(most - least <= 2.0 + 1e-5);
    }
}
