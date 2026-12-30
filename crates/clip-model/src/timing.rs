use crate::Clip;

/// Where a scene sits among the frames of a clip.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Span {
    pub scene: String,
    /// When it starts, in milliseconds.
    pub at: u64,
    /// The clip's frame it starts on.
    pub start: u64,
    pub frames: u64,
}

/// A length in seconds as whole milliseconds. One that makes no sense is 0.
pub fn millis(seconds: f64) -> u64 {
    // The cast takes a number that is not one, or is below 0, for 0.
    (seconds * 1000.0).round() as u64
}

/// The frame that shows the moment `millis`, at `fps` frames a second.
pub fn frame_at(millis: u64, fps: u32) -> u64 {
    ((u128::from(millis) * u128::from(fps) + 500) / 1000) as u64
}

impl Clip {
    /// Where each scene that plays sits, at `fps` frames a second: the clip's own rate, or the one
    /// of an export.
    ///
    /// A scene starts on the frame nearest its moment, worked out from whole milliseconds. No
    /// rounding adds up from scene to scene, and 30 and 60 frames a second start each scene at the
    /// same moment, give or take half a frame.
    pub fn spans(&self, fps: u32) -> Vec<Span> {
        let mut at = 0u64;
        let playing = self.scenes.iter().filter(|scene| !scene.hidden);
        playing
            .map(|scene| {
                let end = at.saturating_add(millis(scene.seconds));
                let start = frame_at(at, fps);
                let span =
                    Span { scene: scene.id.clone(), at, start, frames: frame_at(end, fps) - start };
                at = end;
                span
            })
            .collect()
    }

    /// How long the clip plays, in milliseconds.
    pub fn millis(&self) -> u64 {
        let playing = self.scenes.iter().filter(|scene| !scene.hidden);
        playing.fold(0, |sum, scene| sum.saturating_add(millis(scene.seconds)))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn clip(lengths: &[f64]) -> Clip {
        let scenes: Vec<_> = lengths
            .iter()
            .enumerate()
            .map(|(n, s)| json!({ "id": format!("s{n}"), "name": "S", "seconds": s }))
            .collect();
        Clip::from_json(json!({ "version": 1, "title": "T", "scenes": scenes })).unwrap()
    }

    #[test]
    fn frames_never_drift() {
        // A tenth of a second is no whole number in binary, and a third of one is no whole frame.
        let clip = clip(&[0.1; 300]);
        let spans = clip.spans(30);
        assert_eq!(clip.millis(), 30_000);
        assert_eq!(spans[299].start + spans[299].frames, 900);
        let odd = super::tests::clip(&[0.333; 100]);
        let last = odd.spans(24).pop().unwrap();
        assert_eq!(last.start + last.frames, frame_at(33_300, 24));
        for pair in odd.spans(24).windows(2) {
            assert_eq!(pair[0].start + pair[0].frames, pair[1].start);
        }
    }

    #[test]
    fn both_rates_start_scenes_at_the_same_moment() {
        let clip = clip(&[2.5, 4.017, 3.3]);
        for (slow, fast) in clip.spans(30).iter().zip(clip.spans(60)) {
            assert_eq!(slow.at, fast.at);
            assert!((slow.start * 2).abs_diff(fast.start) <= 1);
        }
    }

    #[test]
    fn a_hidden_scene_takes_no_time() {
        let mut clip = clip(&[1.0, 2.0, 3.0]);
        clip.scenes[1].hidden = true;
        let spans = clip.spans(30);
        assert_eq!(
            spans.iter().map(|s| (&*s.scene, s.start)).collect::<Vec<_>>(),
            [("s0", 0), ("s2", 30)]
        );
        assert_eq!(clip.millis(), 4000);
    }

    #[test]
    fn lengths_that_make_no_sense_are_nothing() {
        assert_eq!((millis(-1.0), millis(f64::NAN)), (0, 0));
        assert_eq!(clip(&[-4.0, 1.0]).spans(30)[1].start, 0);
        clip(&[1e300, 1e300]).spans(120);
    }
}
