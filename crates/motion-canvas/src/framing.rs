//! A clip in another shape than its own: the picture as it is, whole or filling the frame. Nothing in the
//! scenes moves for it.

use canvas_motion::{Frame, Frames, Scene};
use clip_model::Size;
use serde_json::{Value, json};

/// The frame that a clip is put in.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Framing {
    /// In pixels, and even both ways, as video needs.
    pub width: u32,
    pub height: u32,
    /// The picture fills the frame and loses what does not fit. Otherwise all of it shows, with the background of
    /// the clip beside it.
    pub fill: bool,
}

impl Framing {
    /// The frame for a clip of this size, and how much larger the picture is drawn in it. `short` is the short side
    /// of the frame in pixels, the clip's own when missing.
    pub fn new(clip: &Size, shape: &Size, short: Option<u32>, fill: bool) -> (Self, f32) {
        let short = short.unwrap_or(clip.width.min(clip.height));
        let by = f64::from(short) / f64::from(shape.width.min(shape.height));
        let even = |side: u32| ((f64::from(side) * by / 2.0).round() * 2.0) as u32;
        let (width, height) = (even(shape.width), even(shape.height));
        let own = Self { width, height, fill };
        (own, own.scale(clip.width, clip.height) as f32)
    }

    pub fn scale(self, width: u32, height: u32) -> f64 {
        let across = f64::from(self.width) / f64::from(width);
        let down = f64::from(self.height) / f64::from(height);
        if self.fill { across.max(down) } else { across.min(down) }
    }

    /// What is seen of a clip of this size: left, top, width and height.
    pub fn window(self, clip: &Size) -> [f64; 4] {
        let (width, height) = (f64::from(clip.width), f64::from(clip.height));
        let by = self.scale(clip.width, clip.height);
        let [wide, high] =
            [width.min(f64::from(self.width) / by), height.min(f64::from(self.height) / by)];
        [(width - wide) / 2.0, (height - high) / 2.0, wide, high]
    }

    /// Put a frame of the clip in this one, on `behind`.
    pub fn put(self, frame: &Frame, behind: [u8; 4]) -> Vec<u8> {
        let [wide, high] = [self.width, self.height].map(|side| side as usize);
        let mut out = behind.repeat(wide * high);
        // Where the picture begins in the frame, or the frame in the picture.
        let begin = |outer: usize, inner: usize| {
            (outer.saturating_sub(inner) / 2, inner.saturating_sub(outer) / 2, outer.min(inner))
        };
        let (left, skipped, across) = begin(wide, frame.width as usize);
        let (top, above, down) = begin(high, frame.height as usize);
        for row in 0..down {
            let from = ((row + above) * frame.width as usize + skipped) * 4;
            let to = ((row + top) * wide + left) * 4;
            out[to..to + across * 4].copy_from_slice(&frame.pixels[from..from + across * 4]);
        }
        out
    }

    /// The same for a Lottie file of the clip.
    pub fn put_lottie(self, file: &mut Value, behind: Option<[u8; 4]>) {
        let side = |name: &str| file[name].as_u64().unwrap_or(1).max(1) as u32;
        let (width, height) = (side("w"), side("h"));
        let by = self.scale(width, height);
        let still = |value: Value| json!({ "a": 0, "k": value });
        let end = file["op"].clone();
        // It is cut to its own size by every player.
        let clip = json!({
            "ty": 0, "refId": "clip", "ind": 1, "w": width, "h": height,
            "ip": 0, "op": end, "st": 0, "sr": 1, "bm": 0,
            "ks": {
                "a": still(json!([f64::from(width) / 2.0, f64::from(height) / 2.0])),
                "p": still(json!([f64::from(self.width) / 2.0, f64::from(self.height) / 2.0])),
                "s": still(json!([by * 100.0, by * 100.0])),
                "r": still(json!(0)), "o": still(json!(100)),
            },
        });
        let mut layers = vec![clip];
        if let Some([r, g, b, _]) = behind {
            let [w, h] = [self.width, self.height];
            let corners = [[0, 0], [w, 0], [w, h], [0, h]];
            let none = [[0; 2]; 4];
            let part = |c: u8| f64::from(c) / 255.0;
            layers.push(json!({
                "ty": 4, "ind": 2, "ip": 0, "op": end, "st": 0, "sr": 1, "bm": 0,
                "ks": {
                    "a": still(json!([0, 0])), "p": still(json!([0, 0])), "s": still(json!([100, 100])),
                    "r": still(json!(0)), "o": still(json!(100)),
                },
                "shapes": [{ "ty": "gr", "it": [
                    { "ty": "sh", "ks": still(json!({ "c": true, "v": corners, "i": none, "o": none })) },
                    { "ty": "fl", "c": still(json!([part(r), part(g), part(b)])), "o": still(json!(100)), "r": 1 },
                    { "ty": "tr", "p": still(json!([0, 0])), "a": still(json!([0, 0])), "s": still(json!([100, 100])),
                      "r": still(json!(0)), "o": still(json!(100)) },
                ] }],
            }));
        }
        let inner = std::mem::replace(&mut file["layers"], json!(layers));
        if let Some(assets) = file["assets"].as_array_mut() {
            assets.push(json!({ "id": "clip", "layers": inner }));
        }
        file["w"] = json!(self.width);
        file["h"] = json!(self.height);
    }
}

/// The size of a finished frame, in pixels.
pub(crate) fn size(
    framing: Option<Framing>,
    frames: &Frames,
    scene: &Scene,
) -> Result<(u32, u32), String> {
    let drawn = frames.size(scene).map_err(|e| e.to_string())?;
    Ok(framing.map_or(drawn, |framing| (framing.width, framing.height)))
}

/// A colour that is written as `#rrggbb`.
pub(crate) fn colour(text: &str) -> [u8; 4] {
    let part = |n: usize| {
        text.get(n * 2 + 1..n * 2 + 3).and_then(|part| u8::from_str_radix(part, 16).ok())
    };
    let [r, g, b] = [part(0), part(1), part(2)].map(Option::unwrap_or_default);
    [r, g, b, 255]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn puts_a_picture_in_another_shape() {
        let (clip, phone) = (Size::new(1920, 1080), Size::new(1080, 1920));
        let (whole, by) = Framing::new(&clip, &phone, Some(720), false);
        assert_eq!((whole.width, whole.height, by), (720, 1280, 0.375));
        let (full, by) = Framing::new(&clip, &phone, None, true);
        assert_eq!((full.width, full.height), (1080, 1920));
        assert!((by - 1920.0 / 1080.0).abs() < 1e-6);

        let pixels: Vec<u8> = (1..=8).flat_map(|n| [n, 0, 0, 255]).collect();
        let frame = Frame { number: 0, width: 4, height: 2, pixels: &pixels };
        let red = |framing: Framing| -> Vec<u8> {
            framing.put(&frame, [9, 9, 9, 255]).chunks(4).map(|p| p[0]).collect()
        };
        assert_eq!(
            red(Framing { width: 4, height: 4, fill: false }),
            [9, 9, 9, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 9]
        );
        assert_eq!(red(Framing { width: 2, height: 2, fill: true }), [2, 3, 6, 7]);
        assert_eq!(colour("#f5f1e8"), [0xf5, 0xf1, 0xe8, 255]);
    }
}
