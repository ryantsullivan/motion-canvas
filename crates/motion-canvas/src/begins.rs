//! How a scene takes over from the one before it: at once, or over a moment in which both show. The one before
//! stands still at its last frame meanwhile, so no scene gets longer or shorter by it. The page has the same in
//! `canvas/src/begins.ts`.

use canvas_engine::ToolError;
use canvas_motion::Frame;
use clip_model::{Scene, Size};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::tools::err;

/// The field of a scene that says it.
pub const FIELD: &str = "begins";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum How {
    Fade,
    Slide,
    Wipe,
    Circle,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct Begins {
    #[serde(rename = "with")]
    pub how: How,
    pub seconds: f64,
    /// Where the circle opens, in the pixels of the clip. Its middle when missing.
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
}

pub fn schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "How it takes over from the scene before: `fade` (a crossfade), `slide` (it pushes the one before out to the left), `wipe` (it is uncovered from the left) or `circle` (it opens in a circle from `x` and `y`, such as where the thing is that the scene before ended on). A cut when missing, which suits most scenes. The scene keeps its length, and what arrives in it should wait until `seconds` are over.",
        "properties": {
            "with": { "type": "string", "enum": ["fade", "slide", "wipe", "circle"] },
            "seconds": { "type": "number", "minimum": 0.1, "maximum": 3 },
            "x": { "type": "number", "description": "Where a circle opens, in the pixels of the clip. Its middle when missing." },
            "y": { "type": "number" }
        },
        "required": ["with", "seconds"]
    })
}

impl Begins {
    /// What a scene says, or nothing for a cut and for what this version does not know.
    pub fn of(scene: &Scene) -> Option<Self> {
        let own: Self = serde_json::from_value(scene.extra.get(FIELD)?.clone()).ok()?;
        (own.seconds > 0.0)
            .then(|| Self { seconds: own.seconds.min(3.0).min(scene.seconds), ..own })
    }

    /// Refuse what no drawing would follow.
    pub fn check(value: &Value) -> Result<(), ToolError> {
        match serde_json::from_value::<Self>(value.clone()) {
            Ok(own) if (0.1..=3.0).contains(&own.seconds) => Ok(()),
            _ => err(
                "`begins` has `with`, which is `fade`, `slide`, `wipe` or `circle`, and `seconds` from 0.1 to 3. A circle can have `x` and `y`, which are numbers.",
            ),
        }
    }

    /// How many frames of the scene it takes.
    pub fn frames(&self, fps: u32) -> u32 {
        (self.seconds * f64::from(fps)).ceil() as u32
    }

    /// How far it has come at a time of the scene, from 0 to 1.
    pub fn part(&self, time: f64) -> f64 {
        let far = (time / self.seconds).clamp(0.0, 1.0);
        far * far * (3.0 - 2.0 * far)
    }

    /// Where the circle opens in a clip of this size, held to its frame, and how far its furthest corner is.
    fn opens(&self, size: &Size) -> ([f64; 2], f64) {
        let (wide, high) = (f64::from(size.width), f64::from(size.height));
        let x = self.x.unwrap_or(wide / 2.0).clamp(0.0, wide);
        let y = self.y.unwrap_or(high / 2.0).clamp(0.0, high);
        ([x, y], x.max(wide - x).hypot(y.max(high - y)))
    }

    /// A frame of the scene with the last one of the scene before, `part` of the way, in a clip of `size`.
    pub fn mix(&self, before: &[u8], now: &Frame, part: f64, size: &Size) -> Vec<u8> {
        let (wide, row) = (now.width as usize, now.width as usize * 4);
        let across = (wide as f64 * part).round() as usize * 4;
        let rows = before.chunks_exact(row).zip(now.pixels.chunks_exact(row));
        let mut out = Vec::with_capacity(now.pixels.len());
        match self.how {
            How::Fade => {
                let by = (part * 256.0).round() as u32;
                let pixels = before.as_chunks::<4>().0.iter().zip(now.pixels.as_chunks::<4>().0);
                out.extend(pixels.flat_map(|(a, b)| faded(*a, *b, by)));
            }
            How::Slide => rows.for_each(|(a, b)| {
                out.extend_from_slice(&a[across..]);
                out.extend_from_slice(&b[..across]);
            }),
            How::Wipe => rows.for_each(|(a, b)| {
                out.extend_from_slice(&b[..across]);
                out.extend_from_slice(&a[across..]);
            }),
            How::Circle => {
                let ([x, y], reach) = self.opens(size);
                let by = now.width as f64 / f64::from(size.width);
                let (x, y, radius) = (x * by, y * by, reach * by * part);
                for (n, (a, b)) in rows.enumerate() {
                    let down = n as f64 + 0.5 - y;
                    let pixels = a.as_chunks::<4>().0.iter().zip(b.as_chunks::<4>().0);
                    out.extend(pixels.enumerate().flat_map(|(n, (a, b))| {
                        // Its edge is as soft as that of anything drawn. At the end nothing of it is left.
                        let inside = radius - (n as f64 + 0.5 - x).hypot(down) + 0.5;
                        let inside = if part <= 0.0 { 0.0 } else { inside.clamp(0.0, 1.0) };
                        faded(*a, *b, (inside * 256.0).round() as u32)
                    }));
                }
            }
        }
        out
    }
}

/// Between two pixels, `by` of 256 parts of the way. One that is see-through gives no color.
fn faded(a: [u8; 4], b: [u8; 4], by: u32) -> [u8; 4] {
    let [one, other] = [u32::from(a[3]) * (256 - by), u32::from(b[3]) * by];
    let all = one + other;
    if all == 0 {
        return [0; 4];
    }
    let color =
        |n: usize| ((u32::from(a[n]) * one + u32::from(b[n]) * other + all / 2) / all) as u8;
    [color(0), color(1), color(2), ((all + 128) >> 8) as u8]
}

#[cfg(test)]
mod tests {
    use super::*;

    const RED: [u8; 4] = [200, 0, 0, 255];
    const BLUE: [u8; 4] = [0, 0, 100, 255];

    fn one(how: How, seconds: f64) -> Begins {
        Begins { how, seconds, x: None, y: None }
    }

    fn mixed(how: How, part: f64) -> Vec<u8> {
        let now = BLUE.repeat(4);
        let frame = Frame { number: 0, width: 4, height: 1, pixels: &now };
        let size = Size { width: 4, height: 1, ..Size::default() };
        one(how, 1.0).mix(&RED.repeat(4), &frame, part, &size)
    }

    #[test]
    fn goes_from_one_scene_to_the_next() {
        for how in [How::Fade, How::Slide, How::Wipe, How::Circle] {
            assert_eq!(mixed(how, 0.0), RED.repeat(4));
            assert_eq!(mixed(how, 1.0), BLUE.repeat(4));
        }
        assert_eq!(mixed(How::Fade, 0.5)[..4], [100, 0, 50, 255]);
        assert_eq!(mixed(How::Slide, 0.25), [RED, RED, RED, BLUE].concat());
        assert_eq!(mixed(How::Wipe, 0.25), [BLUE, RED, RED, RED].concat());
        // The new scene shows in the middle, with a soft edge.
        let blue: Vec<_> = mixed(How::Circle, 0.5).chunks(4).map(|it| it[2] > 50).collect();
        assert_eq!(blue, [false, true, true, false]);
        // From where it is said to open, whatever size it is drawn in.
        let now = BLUE.repeat(4);
        let frame = Frame { number: 0, width: 4, height: 1, pixels: &now };
        let left = Begins { x: Some(-50.0), ..one(How::Circle, 1.0) };
        let size = Size { width: 40, height: 10, ..Size::default() };
        let seen = left.mix(&RED.repeat(4), &frame, 0.5, &size);
        assert_eq!((&seen[..8], &seen[12..]), (&*BLUE.repeat(2), &RED[..]));
        // Something that is not there takes no part in the color.
        assert_eq!(faded([9, 9, 9, 0], BLUE, 128), [0, 0, 100, 128]);
    }

    #[test]
    fn starts_and_ends_gently() {
        let one = one(How::Fade, 0.5);
        assert_eq!(
            [one.part(0.0), one.part(0.25), one.part(0.5), one.part(9.0)],
            [0.0, 0.5, 1.0, 1.0]
        );
        assert_eq!(one.frames(30), 15);
    }
}
