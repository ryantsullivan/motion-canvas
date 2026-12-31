//! What makes a scene hard to read or strange to its brand: words that run off the frame, are too small or do
//! not stand out, and colours that the kit does not have. For the `check` tool and the marks on the page.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use canvas_engine::color::{Color, contrast};
use canvas_motion::{Frames, Notes, Renderer, Words};
use canvas_tsx::{Element, Setting};
use clip_model::{Scene, code_file};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::check::Finding;
use crate::code;
use crate::film::{Shot, said};
use crate::footage;
use crate::framing::Framing;
use crate::live::Contents;
use crate::media::version_of;
use crate::style::Style;

/// The smallest letters, as a share of the short side of the frame: 24 pixels of 1080.
const SMALLEST: f32 = 24.0 / 1080.0;
/// What WCAG asks of large words, which all words in a clip are.
const STANDS_OUT: f64 = 3.0;
/// Letters may touch the edge by this many pixels before they count as cut.
const EDGE: f32 = 2.0;

/// How near to the edge of the frame words may be, as a share of its short side: 40 pixels of 1080. Screens and
/// players cut off or cover what is nearer.
const ROOM: f32 = 40.0 / 1080.0;

/// What is wrong with a scene as it looks when everything in it has arrived. `known` keeps what was found
/// for scenes that have not changed. `framing` is the frame of an export in another shape. A scene without code, or with code that does not compile, has nothing
/// here: that is told elsewhere.
pub(crate) fn words(
    shot: &Shot,
    scene: &Scene,
    renderer: &Renderer,
    known: &Known,
    framing: Option<Framing>,
) -> Vec<Finding> {
    let at = shot.landed(scene);
    match drawn(shot, scene, renderer, known) {
        Ok((words, notes)) => {
            // Whether a track has its element is not for one moment to say.
            let notes = Notes { unused: Vec::new(), ..notes };
            let left_out = said(&scene.id, &notes).into_iter();
            left_out
                .map(|message| Finding { at: Some(at), ..about(scene, "scene", message) })
                .chain(judge(&words, &shot.contents, scene, at, framing))
                .collect()
        }
        Err(found) => found,
    }
}

/// How many words a scene shows once everything has arrived, those of its charts included.
pub(crate) fn count(shot: &Shot, scene: &Scene, renderer: &Renderer, known: &Known) -> usize {
    let words = drawn(shot, scene, renderer, known).map(|(words, _)| words).unwrap_or_default();
    words.iter().map(|one| crate::pace::count(&one.text)).sum()
}

/// The words of a scene as it is drawn, or what to say when it cannot be.
fn drawn(
    shot: &Shot,
    scene: &Scene,
    renderer: &Renderer,
    known: &Known,
) -> Result<(Vec<Words>, Notes), Vec<Finding>> {
    let at = shot.landed(scene);
    let undrawn = |why: String| {
        let message = format!("“{}” cannot be drawn. {why}", scene.name);
        vec![Finding { at: Some(at), ..about(scene, "scene", message) }]
    };
    let mut ready = match shot.unlabelled(scene) {
        Ok(ready) => ready,
        Err(why) => {
            let source = shot.contents.files.get(&code_file(&scene.id));
            let runs = source.is_some_and(|source| code::problem(&scene.id, source).is_none());
            return Err(if runs { undrawn(why) } else { Vec::new() });
        }
    };
    let (fps, frame) = (shot.contents.clip.fps, shot.frame(scene, at));
    let mut hash = Sha256::new();
    hash.update(frame.to_le_bytes());
    hash.update(serde_json::to_vec(&ready).unwrap_or_default());
    for (_, piece) in footage::pieces(&shot.contents, &scene.id) {
        hash.update(version_of(&shot.folder.join(&piece.src)));
    }
    let key: [u8; 32] = hash.finalize().into();
    let had = known.lock().unwrap().get(&key).cloned();
    let seen = match had.filter(|(when, seen)| seen.is_ok() || when.elapsed() < AGAIN) {
        Some((_, seen)) => seen,
        None => {
            let frames = Frames { fps, range: frame.saturating_sub(1)..frame + 1, scale: 0.5 };
            // Kept until the scene is drawn. What is missing here can come any moment, so it is not kept.
            let _footage = match shot.footage(scene, &mut ready, &frames, || false) {
                Ok(footage) => footage,
                Err(why) => return Err(undrawn(why)),
            };
            let seen = renderer.words(&ready, fps, frame).map_err(|why| why.to_string());
            let mut known = known.lock().unwrap();
            if known.len() >= KEPT {
                known.clear();
            }
            known.insert(key, (Instant::now(), seen.clone()));
            seen
        }
    };
    // Code that compiles can still stop as it runs, and only drawing it shows that.
    seen.map_err(undrawn)
}

fn about(scene: &Scene, kind: &'static str, message: String) -> Finding {
    Finding { kind, scene: scene.id.clone(), message, ..Finding::default() }
}

/// What drawing a scene said, by what it was drawn from, and when.
pub(crate) type Known = std::sync::Mutex<HashMap<[u8; 32], (Instant, Seen)>>;
type Seen = Result<(Vec<Words>, Notes), String>;
const KEPT: usize = 200;
/// How long a scene that could not be drawn is left alone. The machine may have been busy.
const AGAIN: Duration = Duration::from_secs(60);

fn judge(
    words: &[Words],
    contents: &Contents,
    scene: &Scene,
    at: f64,
    framing: Option<Framing>,
) -> Vec<Finding> {
    let size = &contents.clip.size;
    let (wide, high) = (size.width as f32, size.height as f32);
    let [left, top, across, down] = match framing {
        Some(framing) => framing.window(size).map(|side| side as f32),
        None => [0.0, 0.0, wide, high],
    };
    // How large a pixel of the clip is, next to the short side of what it is seen in.
    let seen = framing.map_or(1.0 / wide.min(high), |it| {
        it.scale(size.width, size.height) as f32 / it.width.min(it.height) as f32
    });
    let source = contents.files.get(&code_file(&scene.id));
    let elements = source.and_then(|source| code::outline(&scene.id, source).ok());
    let elements = elements.unwrap_or_default();
    let camera = contents.timelines.get(&scene.id).and_then(|timeline| timeline.get("camera"));
    let whole = camera.is_none_or(|camera| shows_all(camera, at, wide, high));
    let mut out: Vec<Finding> = Vec::new();
    for one in words {
        let mut wrong = Vec::new();
        let [x, y, width, height] = one.area;
        let cut = x < -EDGE || y < -EDGE || x + width > wide + EDGE || y + height > high + EDGE;
        if whole && cut {
            wrong.push("runs off the frame. Use fewer words, smaller ones, or two lines".into());
        } else if whole
            && (x < left - EDGE
                || y < top - EDGE
                || x + width > left + across + EDGE
                || y + height > top + down + EDGE)
        {
            wrong.push(
                "is cut off in this shape. Show the whole picture, or move it nearer to the middle"
                    .into(),
            );
        } else if whole && framing.is_none() {
            let room = [x, y, wide - x - width, high - y - height].into_iter().fold(wide, f32::min);
            if room < ROOM * wide.min(high) {
                wrong.push(format!(
                    "is only {} pixels from the edge of the frame. Keep 120 free, or use fewer or smaller words",
                    room.max(0.0).round()
                ));
            }
        }
        // Rounded, so that letters as large as was asked for are large enough.
        let least = (SMALLEST / seen).round();
        if whole && one.size < least.min(SMALLEST / seen) {
            wrong.push(format!(
                "is {} pixels high, too small to read in a video. Make it {least} or more",
                one.size.round()
            ));
        }
        for ink in one.inks.iter().filter(|ink| ink.steady || ink.opacity > 0.99) {
            let (Some(own), Some(behind)) = (ink.color, one.behind) else { continue };
            let ratio = contrast(color(own), color(behind));
            if ratio < STANDS_OUT {
                let which = match one.inks.len() {
                    1 => String::new(),
                    _ => format!("has “{}”, which ", short(&ink.text)),
                };
                wrong.push(format!(
                    "{which}hardly stands out from what is behind it ({ratio:.1} to 1, and 3 to 1 is the least). Use a stronger color of the kit"
                ));
            }
        }
        let says = one.text.split_whitespace().collect::<Vec<_>>().join(" ");
        let element = drawn_by(&elements, &says);
        for why in wrong {
            let message = format!("In “{}”, “{}” {why}.", scene.name, short(&says));
            let finding = Finding {
                element: element.map(|element| element.id.clone()).unwrap_or_default(),
                at: Some(at),
                ..about(scene, "words", message)
            };
            if !out.contains(&finding) {
                out.push(finding);
            }
        }
    }
    out
}

/// The element that draws these words: the one that has all of them, or else the most. None when two could.
fn drawn_by<'a>(elements: &'a [Element], says: &str) -> Option<&'a Element> {
    let share = |element: &Element| {
        let texts = element.texts.join(" ");
        let texts = texts.split_whitespace().collect::<Vec<_>>().join(" ");
        // Whole words only, so that "5" is not found in "15 days".
        let found = format!(" {says} ").contains(&format!(" {texts} "));
        if found && !texts.is_empty() { texts.len() } else { 0 }
    };
    let most = elements.iter().map(share).max().filter(|most| *most > 0)?;
    let mut all = elements.iter().filter(|element| share(element) == most);
    all.next().filter(|_| all.next().is_none())
}

/// Whether the camera has the whole frame in view at a moment. One that goes near something leaves the rest
/// outside on purpose, and makes small things large.
fn shows_all(camera: &Value, at: f64, wide: f32, high: f32) -> bool {
    let home = [("x", wide / 2.0), ("y", high / 2.0), ("zoom", 1.0), ("rotate", 0.0)];
    home.into_iter().all(|(field, home)| {
        let keys = camera[field].as_array().map(Vec::as_slice).unwrap_or_default();
        let when = |key: &Value| key[0].as_f64().unwrap_or_default();
        let next = keys.iter().position(|key| when(key) > at).unwrap_or(keys.len());
        let around = [next.checked_sub(1).and_then(|n| keys.get(n)), keys.get(next)];
        // Exactly on one, the next has no say yet.
        let on = around[0].is_some_and(|key| when(key) == at);
        let around = around.into_iter().take(if on { 1 } else { 2 }).flatten();
        let mut values = around.filter_map(|key| key[1].as_f64());
        values.all(|value| (value - f64::from(home)).abs() < 0.001)
    })
}

fn color([r, g, b]: [u8; 3]) -> Color {
    let part = |n: u8| f64::from(n) / 255.0;
    Color::rgb(part(r), part(g), part(b))
}

/// What the drawing of a scene says of letters without a font, for which [`letters`] has better words.
pub(crate) const NO_FONT: &str = "No font here has these characters";

/// Words of a scene and its captions with letters that no font of the clip has. The canvas shows them in a
/// font of the browser, and a video has boxes in their place.
pub fn letters(shot: &Shot, scene: &Scene) -> Vec<Finding> {
    let contents = &shot.contents;
    let source = contents.files.get(&code_file(&scene.id));
    let elements = source.and_then(|source| code::outline(&scene.id, source).ok());
    let elements = elements.unwrap_or_default();
    let words = elements.iter().filter(|element| !element.texts.is_empty()).map(|element| {
        let at = crate::check::arrives(contents, &scene.id, &element.id);
        (element.id.clone(), at, element.texts.join(" "))
    });
    let captions = crate::captions::all(contents).0;
    let mine = captions.into_values().flatten().filter(|it| it.scene == scene.id);
    let said = mine.map(|it| (String::new(), it.at, it.text));
    let mut out = Vec::new();
    for (element, at, text) in words.chain(said) {
        if text.is_ascii() {
            continue;
        }
        let gone = canvas_motion::unwritten(shot.style.faces(), &text).unwrap_or_default();
        if gone.is_empty() {
            continue;
        }
        let what = if element.is_empty() { "the caption " } else { "" };
        let message = format!(
            "In “{}”, {what}“{}” will show boxes in a video for {}: the clip has no font with these characters. Use other words, or a brand kit with a font that has them.",
            scene.name,
            short(&text),
            spaced(&gone),
        );
        out.push(Finding { element, at: Some(at), ..about(scene, "letters", message) });
    }
    out
}

/// The first few letters, apart from each other.
fn spaced(letters: &str) -> String {
    let some: Vec<_> = letters.chars().take(12).map(String::from).collect();
    let more = if letters.chars().count() > some.len() { " and more" } else { "" };
    format!("{}{more}", some.join(" "))
}

/// Colours that are typed into a scene and are not in its kit.
pub fn off_kit(contents: &Contents, scene: &Scene, style: &Style) -> Vec<Finding> {
    let Some(source) = contents.files.get(&code_file(&scene.id)) else { return Vec::new() };
    let kit = style.colors.values().filter_map(Value::as_str);
    let kit: Vec<_> = kit.chain(style.chart.iter().map(String::as_str)).collect();
    let kit: Vec<_> = kit.into_iter().filter_map(Color::parse).map(solid).collect();
    let mut out: Vec<Finding> = Vec::new();
    let parts = shared(contents, source);
    let parts = parts.iter().map(|(part, code)| (Some(part), *code));
    let all: Vec<_> = std::iter::once((None, &**source)).chain(parts).collect();
    let all = all
        .into_iter()
        .map(|(part, code)| (part, code, code::outline(&scene.id, code).unwrap_or_default()));
    for (part, source, elements) in all {
        let named = elements.iter().flat_map(named);
        for typed in typed(source).into_iter().chain(named) {
            let color = Color::parse(typed);
            if color.is_some_and(|color| color.a == 0.0 || kit.contains(&solid(color))) {
                continue;
            }
            let mut using = elements.iter().filter(|element| has(element, typed)).peekable();
            let used = using.peek().is_some();
            let element = using.find(|element| !only_cuts(&elements, element));
            // White in a mask is how much of something shows, and not a color.
            if used && element.is_none() {
                continue;
            }
            // What a shared drawing is made of is no element of the scene.
            let element = element.filter(|_| part.is_none());
            let within =
                part.map(|part| format!(", in the shared drawing `{part}`")).unwrap_or_default();
            let finding = Finding {
                element: element.map(|element| element.id.clone()).unwrap_or_default(),
                at: element.map(|element| crate::check::arrives(contents, &scene.id, &element.id)),
                ..about(
                    scene,
                    "color",
                    format!(
                        "“{}” uses the color {typed}{within}, which its brand kit does not have. Take one from the kit, so that another brand and the dark theme work.",
                        scene.name
                    ),
                )
            };
            if !out.contains(&finding) {
                out.push(finding);
            }
        }
    }
    out
}

/// The drawings that a scene shares with others, each with its code.
fn shared<'a>(contents: &'a Contents, source: &str) -> Vec<(String, &'a str)> {
    let parts = crate::parts::parts_of(source).into_iter();
    parts
        .filter_map(|part| {
            let code = contents.files.get(&clip_model::part_file(&part))?;
            Some((part, &**code))
        })
        .collect()
}

/// Colours that an element has by their name, such as `white`.
fn named(element: &Element) -> impl Iterator<Item = &str> {
    const FIELDS: [&str; 7] =
        ["fill", "stroke", "color", "stopColor", "floodColor", "background", "backgroundColor"];
    const NONE: [&str; 7] =
        ["none", "currentcolor", "inherit", "initial", "unset", "context-fill", "context-stroke"];
    // A component of the scene's own can mean anything by a word.
    let drawn = element.name.starts_with(|c: char| c.is_ascii_lowercase());
    let settings = element.props.iter().chain(&element.style).filter(move |_| drawn);
    settings.filter(|(field, _)| FIELDS.contains(&&***field)).filter_map(|(_, setting)| {
        let Setting::Value(value) = setting else { return None };
        let name = value.as_str()?;
        let word = !name.is_empty() && name.chars().all(|c| c.is_ascii_alphabetic() || c == '-');
        (word && !NONE.contains(&&*name.to_ascii_lowercase())).then_some(name)
    })
}

/// Whether an element is in a mask or a cut, which nobody sees.
fn only_cuts(elements: &[Element], element: &Element) -> bool {
    let mut at = Some(element);
    while let Some(one) = at {
        if ["mask", "clipPath"].contains(&&*one.name) {
            return true;
        }
        at = elements.iter().find(|around| Some(&around.id) == one.parent.as_ref());
    }
    false
}

fn solid(color: Color) -> String {
    Color { a: 1.0, ..color }.hex()
}

fn has(element: &Element, typed: &str) -> bool {
    let mut settings = element.props.values().chain(element.style.values());
    settings.any(|setting| match setting {
        Setting::Value(value) => value.as_str() == Some(typed),
        Setting::Code(code) => code.contains(typed),
    })
}

/// The colours in quotes in some code, as numbers. Names such as `red` are words as well: see [`named`].
fn typed(source: &str) -> Vec<&str> {
    let mut out = Vec::new();
    // A line that is only said is not run.
    for line in source.lines().filter(|line| !line.trim_start().starts_with("//")) {
        // An apostrophe opens nothing, so each quote is tried by itself.
        for (from, quote) in line.match_indices(['"', '\'', '`']) {
            let Some((text, _)) = line[from + 1..].split_once(quote) else { continue };
            let numbers = text.starts_with('#') || text.contains('(');
            if numbers && Color::parse(text).is_some() && !out.contains(&text) {
                out.push(text);
            }
        }
    }
    out
}

/// Where the code of a scene goes by the clock, by chance or by the network. The renderer gives such code
/// the same time and numbers for each frame, which is hardly what it was written for.
pub fn restless(contents: &Contents, scene: &Scene) -> Vec<Finding> {
    let file = code_file(&scene.id);
    let Some(source) = contents.files.get(&file) else { return Vec::new() };
    let own = code::timeless(&file, source).into_iter();
    let own = own.map(|(line, why)| format!("Line {line} of the code of “{}”: {why}", scene.name));
    let parts = shared(contents, source).into_iter().flat_map(|(part, source)| {
        let found = code::timeless(&clip_model::part_file(&part), source).into_iter();
        found.map(move |(line, why)| format!("Line {line} of the shared drawing `{part}`: {why}"))
    });
    own.chain(parts)
        .map(|message| Finding { at: Some(0.0), ..about(scene, "clock", message) })
        .collect()
}

fn short(text: &str) -> String {
    match text.char_indices().nth(60) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.into(),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn finds_colours_in_quotes() {
        let code = "const RED = '#ff0000';\n// not '#00ff00'\n<rect fill=\"rgb(1, 2, 3)\" id=\"a\" stroke={`#abc`} />\n<tspan>Don't</tspan><tspan fill=\"#ff00aa\">wait</tspan>";
        assert_eq!(typed(code), ["#ff0000", "rgb(1, 2, 3)", "#abc", "#ff00aa"]);
    }

    #[test]
    fn finds_the_element_that_draws_words() {
        let code = r#"export default () => <g>
            <text data-dc-id="n">5</text>
            <text data-dc-id="title">15 days of 5</text>
            <text data-dc-id="a">Twice</text>
            <text data-dc-id="b">Twice</text>
        </g>;"#;
        let elements = code::outline("s", code).unwrap();
        let of = |says| drawn_by(&elements, says).map(|element| &*element.id);
        assert_eq!(of("15 days of 5"), Some("title"));
        assert_eq!(of("5"), Some("n"));
        assert_eq!((of("15"), of("Twice")), (None, None));
    }

    #[test]
    fn knows_when_a_camera_shows_all() {
        let shows = |camera: Value, at| shows_all(&camera, at, 1920.0, 1080.0);
        let back = json!({ "zoom": [[0, 2], [1, 1], [3, 1], [4, 2]] });
        assert!(!shows(back.clone(), 0.5) && shows(back.clone(), 1.0) && shows(back.clone(), 2.0));
        assert!(shows(back.clone(), 3.0) && !shows(back.clone(), 3.5) && !shows(back, 9.0));
        assert!(shows(json!({}), 0.0) && shows(json!({ "x": [[0, 960]], "y": [[0, 540]] }), 1.0));
        assert!(!shows(json!({ "x": [[0, 900]] }), 1.0));
    }
}
