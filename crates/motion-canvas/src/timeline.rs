//! A scene's timeline file as the live clip keeps it: an object whose `tracks` are held one by one, so
//! that two edits collide only on the same element. canvas-motion reads, checks and writes the file, and
//! its `docs/MOTION.md` in canvas-design is the contract.

use canvas_motion::{Names, ParseError, Problem, VERSION};
use clip_model::ReadError;
use serde_json::{Map, Number, Value, json};

/// The field with a track for each element, by its id.
pub const TRACKS: &str = "tracks";

/// The entrance and exit of a chart or a diagram, which comes part by part and does that itself. Its
/// `stagger` is the time from one part to the next.
pub const PART_BY_PART: &str = "build";

/// What the player knows besides its own presets. `canvas/frame/runtime.ts` has the same.
pub fn added() -> Value {
    json!({ "presets": { PART_BY_PART: { "enter": {}, "exit": {} } } })
}

/// A timeline as JSON, with the numbers and the fields that its file has.
pub type Timeline = Map<String, Value>;

/// A timeline in which nothing moves.
pub fn empty() -> Timeline {
    held(&canvas_motion::Timeline::default())
}

pub fn read(bytes: &[u8]) -> Result<Timeline, ReadError> {
    let text = std::str::from_utf8(bytes)
        .map_err(|_| ReadError::Broken("it is not UTF-8 text; save it as UTF-8".into()))?;
    parse(text).map(|timeline| held(&timeline))
}

/// The file as it is written. A page can put anything in the live clip, so this can fail.
pub fn write(timeline: &Timeline) -> Result<String, ReadError> {
    typed(timeline).map(|timeline| timeline.to_json())
}

/// The timeline as its file would hold it, so that times and values with more decimals than are
/// written do not look like a change. One that cannot be written stays as it is, and a save says why.
pub fn as_written(timeline: Timeline) -> Timeline {
    typed(&timeline).map_or(timeline, |typed| held(&typed))
}

/// Put what `was` had in place of each track and field that cannot be written, so that the rest can be.
/// Answers with why for each of those.
pub fn mend(timeline: &mut Timeline, was: Option<&Timeline>) -> Vec<ReadError> {
    if typed(timeline).is_ok() {
        return Vec::new();
    }
    let mut wrong = Vec::new();
    let mut check =
        |fields: &mut Timeline, was: Option<&Timeline>, alone: fn(&str, &Value) -> Value| {
            for name in fields.keys().cloned().collect::<Vec<_>>() {
                let Err(why) = parse(&alone(&name, &fields[&name]).to_string()) else { continue };
                wrong.push(why);
                match was.and_then(|was| was.get(&name)) {
                    Some(was) => fields[&name] = was.clone(),
                    None => drop(fields.shift_remove(&name)),
                }
            }
        };
    let tracks_of = |timeline: &Timeline| timeline.get(TRACKS).and_then(Value::as_object).cloned();
    let mut tracks = tracks_of(timeline).unwrap_or_default();
    check(
        &mut tracks,
        was.and_then(tracks_of).as_ref(),
        |id, track| json!({ "version": VERSION, TRACKS: { id: track } }),
    );
    timeline.insert(TRACKS.into(), json!(tracks));
    check(timeline, was, |name, value| {
        let mut alone = json!({ "version": VERSION });
        alone[name] = value.clone();
        alone
    });
    timeline.entry("version").or_insert(json!(VERSION));
    *timeline = as_written(std::mem::take(timeline));
    wrong
}

/// What would not play as it is written, as sentences, in a scene of this many seconds when
/// that is known.
pub fn problems(timeline: &Timeline, seconds: Option<f64>) -> Vec<String> {
    let names = Names { presets: vec![PART_BY_PART.into()], ..Names::default() };
    let found = typed(timeline).map(|timeline| timeline.problems(&names, seconds));
    let say = |Problem { element, field, message }| match element {
        Some(element) => format!("`{element}`, `{field}`: {message}"),
        None => format!("The camera, `{field}`: {message}"),
    };
    found.map_or_else(|e| vec![format!("It {e}.")], |found| found.into_iter().map(say).collect())
}

fn parse(text: &str) -> Result<canvas_motion::Timeline, ReadError> {
    canvas_motion::Timeline::parse(text).map_err(|e| match e {
        ParseError::Broken(why) => ReadError::Broken(why),
        ParseError::Newer(version) => ReadError::Newer(version),
    })
}

fn typed(timeline: &Timeline) -> Result<canvas_motion::Timeline, ReadError> {
    parse(&serde_json::to_string(timeline).expect("a timeline is always JSON"))
}

fn held(timeline: &canvas_motion::Timeline) -> Timeline {
    let mut held: Timeline =
        serde_json::from_str(&timeline.to_json()).expect("a timeline is written as an object");
    // Fields that the format does not know are written as they were typed.
    held.values_mut().for_each(plain_numbers);
    held
}

/// Hold `2.0` as `2`, so the same number is the same value however it was typed.
fn plain_numbers(value: &mut Value) {
    match value {
        Value::Number(n) => {
            if let Some(whole) = n.as_f64().filter(|x| x.fract() == 0.0 && x.abs() < 1e15) {
                *n = Number::from(whole as i64);
            }
        }
        Value::Array(list) => list.iter_mut().for_each(plain_numbers),
        Value::Object(fields) => fields.values_mut().for_each(plain_numbers),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn holds_a_timeline_as_its_file_does() {
        let file =
            r#"{"version":1,"tracks":{"b":{"x":[[1.00049,2.0]],"later":true},"a":{}},"mine":2.0}"#;
        let timeline = read(file.as_bytes()).unwrap();
        assert_eq!(timeline[TRACKS]["b"]["x"].to_string(), "[[1,2]]");
        assert_eq!(timeline[TRACKS].as_object().unwrap().keys().collect::<Vec<_>>(), ["b", "a"]);
        assert_eq!((&timeline["mine"], &timeline[TRACKS]["b"]["later"]), (&2.into(), &true.into()));
        let text = write(&timeline).unwrap();
        assert_eq!(read(text.as_bytes()).unwrap(), timeline);
        assert_eq!(as_written(timeline.clone()), timeline);
        assert_eq!(read(br#"{"version":1}"#).unwrap(), empty());
    }

    #[test]
    fn says_what_would_not_play() {
        let file = r#"{"version":1,"tracks":{"a":{"enter":{"at":3,"dur":2,"preset":"spin"}}},"camera":{"zoom":[[0,0]]}}"#;
        let said = problems(&read(file.as_bytes()).unwrap(), Some(4.0));
        assert_eq!(said.len(), 3, "{said:?}");
        assert!(said[0].starts_with("`a`, `enter`: "), "{said:?}");
        assert!(said[2].starts_with("The camera, `zoom`: "), "{said:?}");
    }
}
