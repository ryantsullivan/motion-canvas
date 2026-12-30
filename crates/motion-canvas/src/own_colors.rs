//! The colors of its own that a clip without a brand kit can have. With a few of them, the rest of the names that
//! a kit has are worked out, so that nothing on a warm ground is left in the cool greys of the starter kit.

use canvas_engine::ToolError;
use canvas_engine::color::{Color, contrast};
use canvas_engine::kits::Kit;
use clip_model::{Clip, Theme};
use serde_json::{Map, Value, json};

use crate::kit::STARTER;
use crate::tools::err;

/// The field of `clip.json` that has them, by name.
pub const FIELD: &str = "colors";
const MOST: usize = 48;

pub fn schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "Colors of its own, by name, as `#rrggbb`, for a clip that has no brand kit: it suits the subject, and looks like no other clip. Give `canvas` (the ground), `text` and `accent`, from which the kit's other names follow, and one for each thing that is drawn, such as `crust` or `night`. Scenes use them as `color.crust`. Those that are not given stay as they are. Null takes one away, or all of them.",
        "additionalProperties": { "type": ["string", "null"], "pattern": "^#[0-9a-fA-F]{6}$" }
    })
}

/// Refuse what no scene could use.
pub fn check(colors: &Value) -> Result<(), ToolError> {
    let Some(colors) = colors.as_object() else {
        return err("`colors` has a color for each name, such as `{ \"canvas\": \"#f6e7cf\" }`.");
    };
    if colors.len() > MOST {
        return err(format!("A clip can have {MOST} colors of its own. Use fewer."));
    }
    for (name, color) in colors {
        let mut letters = name.chars();
        let named = letters.next().is_some_and(|first| first.is_ascii_lowercase())
            && letters.all(|c| c.is_ascii_alphanumeric())
            && name.len() <= 32;
        if !named {
            return err(format!(
                "`{name}` cannot be the name of a color. Use one like `crust` or `nightSky`."
            ));
        }
        if color.as_str().and_then(hex).is_none() {
            return err(format!("The color `{name}` is written as `#rrggbb`."));
        }
    }
    Ok(())
}

/// The colors that a clip has after a change to some of them. None are left when it takes them all away.
pub fn changed(clip: &Clip, given: &Value) -> Result<Option<Value>, ToolError> {
    if given.is_null() {
        return Ok(None);
    }
    let Some(given) = given.as_object() else { return check(given).map(|()| None) };
    let mut all = clip.extra.get(FIELD).and_then(Value::as_object).cloned().unwrap_or_default();
    for (name, color) in given {
        if color.is_null() {
            all.shift_remove(name);
        } else {
            all.insert(name.clone(), color.clone());
        }
    }
    let all = Value::Object(all);
    check(&all)?;
    Ok(all.as_object().is_some_and(|all| !all.is_empty()).then_some(all))
}

/// The names of the kit that follow from the ground, the words on it and the accent, and these three.
pub fn of_the_kit() -> Vec<&'static str> {
    let any = Color::rgb(1.0, 1.0, 1.0);
    follow(any, any, any).into_iter().map(|(name, _)| name).collect()
}

/// What a clip has of its own. A value that this version cannot read is left out.
fn of(clip: &Clip) -> Map<String, Value> {
    let own = clip.extra.get(FIELD).and_then(Value::as_object).cloned().unwrap_or_default();
    own.into_iter().filter(|(_, color)| color.as_str().and_then(hex).is_some()).collect()
}

/// Whether a kit leaves room for them. One of a brand does not.
pub fn fit(kit: Option<&Kit>) -> bool {
    kit.is_none_or(|kit| kit.id == STARTER)
}

/// The theme of a clip: that of its own ground, when it has one.
pub fn theme(clip: &Clip, kit: Option<&Kit>) -> Theme {
    let ground = of(clip).get("canvas").and_then(Value::as_str).and_then(hex);
    match ground.filter(|_| fit(kit)) {
        Some(ground) if dark(ground) => Theme::Dark,
        Some(_) => Theme::Light,
        None => clip.theme.clone(),
    }
}

/// Put a clip's own colors among those of its kit. A brand kit keeps its names, and the others are there with
/// it too, or scenes that use them could not be drawn.
pub fn put(clip: &Clip, kit: Option<&Kit>, colors: &mut Map<String, Value>) {
    let own = of(clip);
    let fits = fit(kit);
    if fits && ["canvas", "text", "accent"].iter().any(|name| own.contains_key(*name)) {
        let now = |name: &str| {
            let color = own.get(name).or_else(|| colors.get(name)).and_then(Value::as_str);
            color.and_then(hex)
        };
        if let (Some(canvas), Some(text), Some(accent)) =
            (now("canvas"), now("text"), now("accent"))
        {
            for (name, color) in follow(canvas, text, accent) {
                colors.insert(name.into(), json!(color.hex()));
            }
        }
    }
    for (name, color) in own {
        if fits || !colors.contains_key(&name) {
            colors.insert(name, color);
        }
    }
}

/// The names that follow from the ground, the words on it and the accent.
fn follow(canvas: Color, text: Color, accent: Color) -> Vec<(&'static str, Color)> {
    let white = Color::rgb(1.0, 1.0, 1.0);
    // Something that lies on the ground is lighter than it.
    let raised = |by: f64| match dark(canvas) {
        true => mix(canvas, text, by * 0.12),
        false => mix(canvas, white, by * 0.6),
    };
    let ink = |by: f64| mix(canvas, text, by);
    // Words that step back, but no further than they can be read.
    let quiet = |by: f64| {
        let reads = |ink: Color| [canvas, raised(1.0)].iter().all(|on| contrast(ink, *on) >= 4.5);
        let steps = (0..10).map(|step| ink(by + f64::from(step) * 0.04));
        steps.into_iter().find(|ink| reads(*ink)).unwrap_or(text)
    };
    let tint = |by: f64| mix(canvas, accent, by);
    let on = |under: Color| {
        let all = [canvas, text, white];
        let best =
            all.into_iter().max_by(|a, b| contrast(*a, under).total_cmp(&contrast(*b, under)));
        best.unwrap_or(white)
    };
    vec![
        ("canvas", canvas),
        ("text", text),
        ("accent", accent),
        ("surface", raised(1.0)),
        ("surfaceRaised", raised(1.4)),
        ("surfaceSunken", ink(0.05)),
        ("surfaceHover", ink(0.07)),
        ("surfaceActive", ink(0.12)),
        ("border", ink(0.14)),
        ("borderStrong", ink(0.32)),
        ("controlBorder", ink(0.5)),
        ("textMuted", quiet(0.76)),
        ("textFaint", quiet(0.66)),
        ("textInverse", canvas),
        ("accentHover", mix(accent, text, 0.2)),
        ("accentSoft", tint(0.16)),
        ("accentText", on(accent)),
        ("focus", accent),
        ("selection", tint(0.28)),
        ("chart1", accent),
        ("chartTrack", tint(0.12)),
        ("chartSeq1", tint(0.16)),
        ("chartSeq2", tint(0.35)),
        ("chartSeq3", tint(0.58)),
        ("chartSeq4", tint(0.8)),
        ("chartSeq5", accent),
        ("chartSeq6", mix(accent, text, 0.4)),
    ]
}

fn dark(ground: Color) -> bool {
    ground.luminance() < 0.18
}

/// Only `#rrggbb`, which every part that draws can read.
fn hex(text: &str) -> Option<Color> {
    let digits = text.strip_prefix('#')?;
    let plain = digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_hexdigit());
    plain.then(|| Color::parse(text)).flatten()
}

fn mix(a: Color, b: Color, by: f64) -> Color {
    let part = |a: f64, b: f64| a + (b - a) * by.clamp(0.0, 1.0);
    Color::rgb(part(a.r, b.r), part(a.g, b.g), part(a.b, b.b))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip(colors: Value) -> Clip {
        let mut clip = Clip::new("One");
        clip.extra.insert(FIELD.into(), colors);
        clip
    }

    #[test]
    fn the_rest_follows_from_a_few() {
        let own = clip(
            json!({ "canvas": "#23304d", "text": "#f6e7cf", "accent": "#e8a13c", "crust": "#b5682a" }),
        );
        let mut colors = Map::new();
        put(&own, None, &mut colors);
        assert_eq!((&colors["canvas"], &colors["crust"]), (&json!("#23304d"), &json!("#b5682a")));
        let of = |name: &str| hex(colors[name].as_str().unwrap()).unwrap();
        assert_eq!(theme(&own, None), Theme::Dark);
        assert!(contrast(of("accentText"), of("accent")) >= 4.5);
        for name in ["textMuted", "textFaint"] {
            for ground in ["canvas", "surface"] {
                assert!(contrast(of(name), of(ground)) >= 4.5, "{name} on {ground}");
            }
        }
        // One that is given stays as it is given.
        let own = clip(json!({ "canvas": "#fff4e0", "surface": "#ffffff" }));
        put(&own, None, &mut colors);
        assert_eq!((&colors["surface"], theme(&own, None)), (&json!("#ffffff"), Theme::Light));
    }

    #[test]
    fn refuses_what_no_scene_can_use() {
        assert!(check(&json!({ "canvas": "#fff4e0", "nightSky2": "#000000" })).is_ok());
        for bad in [
            json!({ "a b": "#000000" }),
            json!({ "a": "red" }),
            json!({ "a": "#fff" }),
            json!(["#000000"]),
        ] {
            assert!(check(&bad).is_err(), "{bad}");
        }
        // What somebody wrote into the file by hand and cannot be read is passed over.
        let mut colors = Map::new();
        put(&clip(json!({ "a": 1, "b": "red" })), None, &mut colors);
        assert!(colors.is_empty());
    }
}
