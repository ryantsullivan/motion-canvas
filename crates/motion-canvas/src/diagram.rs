//! A diagram of another canvas, an SVG file, taken apart so that a scene can bring in its boxes one by
//! one and draw its connectors: which parts it has, where each is, and when it comes. Only shapes and
//! words are taken over, so nothing in the file can run or load anything.

use kurbo::{Affine, BezPath, Circle, Ellipse, Point, Rect, Shape as _};
use roxmltree::{Document, Node};
use serde::Serialize;
use serde_json::{Map, Value, json};
use svgtypes::PointsParser;

/// The elements a scene draws. Others are left out, with what is in them.
const DRAWN: [&str; 20] = [
    "g",
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "text",
    "tspan",
    "defs",
    "linearGradient",
    "radialGradient",
    "stop",
    "clipPath",
    "mask",
    "marker",
    "pattern",
    "use",
    "a",
];
/// Elements that say something about the drawing and show nothing.
const SILENT: [&str; 4] = ["title", "desc", "metadata", "style"];
/// Elements whose content is not where it is written.
const KEPT_ASIDE: [&str; 7] =
    ["defs", "clipPath", "mask", "marker", "pattern", "linearGradient", "radialGradient"];

/// How far from a box the end of a connector to it can be, as a part of the drawing's size.
const NEAR: f64 = 0.04;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Part {
    pub id: String,
    /// When it comes, from 0. A connector comes half a step before the box it leads to.
    pub turn: f64,
    /// It connects others.
    pub joins: bool,
    /// `[x, y, width, height]` among the elements it is written with.
    #[serde(rename = "box")]
    pub inside: [f64; 4],
    /// The same in the pixels of the whole drawing.
    #[serde(skip)]
    pub on: Rect,
    /// Its words.
    #[serde(skip)]
    pub words: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Drawing {
    #[serde(rename = "box")]
    pub frame: [f64; 4],
    pub parts: Vec<Part>,
    shapes: Vec<Value>,
    /// The names of elements that were left out.
    #[serde(skip)]
    pub left_out: Vec<String>,
}

/// Read an SVG file. The error reads on from the file's name.
pub fn read(text: &str) -> Result<Drawing, String> {
    // Many tools write a DOCTYPE. The parser loads nothing it names, and limits what entities become.
    let options = roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() };
    let document = Document::parse_with_options(text, options)
        .map_err(|e| format!("is not an SVG file: {e}"))?;
    let root = document.root_element();
    if root.tag_name().name() != "svg" {
        return Err("is not an SVG file".into());
    }
    let numbers = |text: &str| -> Vec<f64> {
        let parts = text.split([' ', ',', '\n', '\t']).filter(|part| !part.is_empty());
        parts.filter_map(|part| part.parse().ok()).collect()
    };
    let size = |name| root.attribute(name).and_then(length);
    let frame = match root.attribute("viewBox").map(numbers).as_deref() {
        Some(&[x, y, width, height]) => [x, y, width, height],
        _ => [0.0, 0.0, size("width").unwrap_or(0.0), size("height").unwrap_or(0.0)],
    };
    if !(frame[2] > 0.0 && frame[3] > 0.0 && frame.iter().all(|n| n.is_finite())) {
        return Err("does not say how large it is. It needs a `viewBox`".into());
    }
    let mut reader = Reader {
        rules: Rules::default(),
        marked: Vec::new(),
        parts: Vec::new(),
        ends: Vec::new(),
        left_out: Vec::new(),
    };
    reader.rules = Rules::read(root);
    if reader.rules.others {
        reader.left_out.push("style".into());
    }
    reader.marked = parts_of(root);
    let look = inherited(root, &reader.rules);
    let mut shapes = reader.children(root, Affine::IDENTITY, &look, false).shapes;
    // What the root says of all its text holds for the shapes, which leave the root behind.
    if !look.is_empty() {
        shapes = vec![json!({ "tag": "g", "props": look, "inside": shapes })];
    }
    let Reader { mut parts, ends, left_out, .. } = reader;
    if parts.is_empty() {
        return Err("has nothing in it that a clip can draw".into());
    }
    order(&mut parts, &ends, NEAR * frame[2].max(frame[3]));
    Ok(Drawing { frame, parts, shapes, left_out })
}

/// The attributes of the root that its children take over.
fn inherited(root: Node, rules: &Rules) -> Map<String, Value> {
    let mut look = props(root, rules);
    let own = |name: &str| {
        ["font", "fill", "stroke"].iter().any(|kind| name.starts_with(kind))
            || [
                "color",
                "textAnchor",
                "letterSpacing",
                "wordSpacing",
                "dominantBaseline",
                "opacity",
            ]
            .contains(&name)
    };
    look.retain(|name, _| own(name));
    look
}

/// The elements that are parts, with their ids: what a canvas marked, or else the groups that have an
/// id, or else what is directly in the drawing.
fn parts_of(root: Node) -> Vec<(roxmltree::NodeId, String)> {
    let shown = |node: &Node| {
        node.is_element()
            && DRAWN.contains(&node.tag_name().name())
            && !node.ancestors().any(|a| KEPT_ASIDE.contains(&a.tag_name().name()))
    };
    for mark in ["data-anchor", "data-dc-id", "id"] {
        let named = root.descendants().skip(1).filter(shown);
        let named = named.filter(|node| mark != "id" || node.tag_name().name() == "g");
        let found: Vec<_> =
            named.filter_map(|node| Some((node.id(), node.attribute(mark)?.to_string()))).collect();
        // One group around everything is the drawing and no part of it.
        if found.len() > 1 {
            return found;
        }
    }
    let mut from = root;
    loop {
        let all: Vec<_> = from.children().filter(shown).collect();
        match &all[..] {
            [one] if one.tag_name().name() == "g" => from = *one,
            all => {
                let named = all.iter().enumerate();
                return named.map(|(n, node)| (node.id(), format!("part-{}", n + 1))).collect();
            }
        }
    }
}

/// What was read inside an element.
#[derive(Default)]
struct Read {
    shapes: Vec<Value>,
    /// Where it is, among the elements that it is written with and on the whole drawing.
    inside: Option<Rect>,
    on: Option<Rect>,
    /// The ends of its open lines, on the whole drawing.
    ends: Vec<Point>,
    /// It has a shape that has an inside, which the head of an arrow is not.
    solid: bool,
    words: Vec<String>,
}

impl Read {
    fn add(&mut self, other: Read, place: Affine) {
        self.shapes.extend(other.shapes);
        let around = |a: Option<Rect>, b: Option<Rect>| match (a, b) {
            (Some(a), Some(b)) => Some(a.union(b)),
            (a, b) => a.or(b),
        };
        self.inside = around(self.inside, other.inside.map(|r| place.transform_rect_bbox(r)));
        self.on = around(self.on, other.on);
        self.ends.extend(other.ends);
        self.solid |= other.solid;
        self.words.extend(other.words);
    }
}

struct Reader {
    rules: Rules,
    marked: Vec<(roxmltree::NodeId, String)>,
    parts: Vec<Part>,
    /// The ends of the lines of each part.
    ends: Vec<Vec<Point>>,
    left_out: Vec<String>,
}

impl Reader {
    fn children(&mut self, node: Node, to: Affine, look: &Map<String, Value>, aside: bool) -> Read {
        let mut all = Read::default();
        let text = matches!(node.tag_name().name(), "text" | "tspan");
        for child in node.children() {
            if let (true, Some(words)) = (text && child.is_text(), child.text()) {
                all.shapes.push(json!(words));
                all.words.push(words.trim().to_string());
            } else if child.is_element() {
                let read = self.element(child, to, look, aside);
                all.add(read, Affine::IDENTITY);
            }
        }
        all
    }

    fn element(&mut self, node: Node, to: Affine, look: &Map<String, Value>, aside: bool) -> Read {
        let tag = node.tag_name().name();
        if !DRAWN.contains(&tag) {
            if !SILENT.contains(&tag) && !self.left_out.iter().any(|name| name == tag) {
                self.left_out.push(tag.to_string());
            }
            return Read::default();
        }
        let aside = aside || KEPT_ASIDE.contains(&tag);
        let props = props(node, &self.rules);
        let place = node
            .attribute("transform")
            .and_then(|text| text.parse().ok())
            .map_or(Affine::IDENTITY, |t: svgtypes::Transform| {
                Affine::new([t.a, t.b, t.c, t.d, t.e, t.f])
            });
        let on = to * place;
        let mut look = look.clone();
        look.extend(props.clone());
        // Its place is kept from the start, so that a part comes before the parts inside it.
        let part = self.marked.iter().find(|(id, _)| *id == node.id()).map(|(_, id)| id.clone());
        let part = part.filter(|_| !aside).map(|id| {
            let zero = Rect::ZERO;
            let part = Part {
                id,
                turn: 0.0,
                joins: false,
                inside: [0.0; 4],
                on: zero,
                words: String::new(),
            };
            self.parts.push(part);
            self.ends.push(Vec::new());
            self.parts.len() - 1
        });
        let mut inner = self.children(node, on, &look, aside);
        let mut shape = json!({ "tag": if tag == "a" { "g" } else { tag } });
        if !props.is_empty() {
            shape["props"] = json!(props);
        }
        if !inner.shapes.is_empty() {
            shape["inside"] = json!(std::mem::take(&mut inner.shapes));
        }
        if !aside && let Some(outline) = outline(node, tag, &look, &inner.words) {
            let filled = look.get("fill").and_then(Value::as_str) != Some("none");
            let open = matches!(tag, "path" | "line" | "polyline") && !filled || tag == "line";
            let line = open.then(|| points(&outline)).flatten();
            if let Some(line) = &line {
                inner.ends.extend([line[0], line[line.len() - 1]].map(|p| on * p));
                shape["line"] =
                    json!(line.iter().map(|p| [tidy(p.x), tidy(p.y)]).collect::<Vec<_>>());
            }
            // An arrow's head is a small polygon or path, and words are no box.
            inner.solid |= line.is_none() && matches!(tag, "rect" | "circle" | "ellipse");
            let bounds = outline.bounding_box();
            let whole = Read {
                inside: Some(bounds),
                on: Some(on.transform_rect_bbox(bounds)),
                ..Read::default()
            };
            inner.add(whole, Affine::IDENTITY);
        }
        if let Some(n) = part {
            shape["part"] = json!(n);
            let inside = place.transform_rect_bbox(inner.inside.unwrap_or(Rect::ZERO));
            let part = &mut self.parts[n];
            part.joins = !inner.ends.is_empty() && !inner.solid;
            part.inside = [inside.x0, inside.y0, inside.width(), inside.height()].map(tidy);
            part.on = inner.on.unwrap_or(Rect::ZERO);
            part.words = inner.words.join(" ").split_whitespace().collect::<Vec<_>>().join(" ");
            self.ends[n] = inner.ends.clone();
        }
        let mut out = Read { shapes: vec![shape], ..Read::default() };
        if !aside {
            out.add(inner, place);
        }
        out
    }
}

/// When each part comes: the boxes as they are written, and a connector just before the later of the
/// boxes it touches.
fn order(parts: &mut [Part], ends: &[Vec<Point>], near: f64) {
    let mut turn = 0.0;
    for part in parts.iter_mut().filter(|part| !part.joins) {
        part.turn = turn;
        turn += 1.0;
    }
    let boxes: Vec<(f64, Rect)> =
        parts.iter().filter(|part| !part.joins).map(|part| (part.turn, part.on)).collect();
    for (part, ends) in parts.iter_mut().zip(ends).filter(|(part, _)| part.joins) {
        // The nearest box to an end. Of several around it the smallest, since a lane holds boxes too.
        let at = |end: &Point| {
            let far = |on: &Rect| {
                let across = (on.x0 - end.x).max(end.x - on.x1).max(0.0);
                let down = (on.y0 - end.y).max(end.y - on.y1).max(0.0);
                across.hypot(down)
            };
            let close = boxes.iter().filter(|(_, on)| far(on) <= near);
            let nearest = close.min_by(|(_, a), (_, b)| {
                far(a).total_cmp(&far(b)).then(a.area().total_cmp(&b.area()))
            });
            nearest.map(|(turn, _)| *turn)
        };
        let touched: Vec<f64> = ends.iter().filter_map(at).collect();
        part.turn = match touched[..] {
            // One that leads back waits until the box it comes from is there.
            [from, to] if from > to => from + 0.5,
            [_, turn] | [turn] => (turn - 0.5).max(0.0),
            _ => {
                turn += 1.0;
                turn - 1.0
            }
        };
    }
}

fn tidy(n: f64) -> f64 {
    (n * 100.0).round() / 100.0
}

fn length(text: &str) -> Option<f64> {
    text.trim().trim_end_matches("px").parse().ok()
}

/// The attributes that change how an element looks, by the names that React has for them.
fn props(node: Node, rules: &Rules) -> Map<String, Value> {
    let mut out = Map::new();
    let mut put = |name: &str, value: &str| {
        let own = name.starts_with("on") || name.starts_with("data-") || name.starts_with("aria-");
        let skip =
            ["class", "style", "role", "tabindex", "target", "rel", "space", "lang", "cursor"];
        // Nothing is loaded from anywhere: a link or an address stays inside the file.
        let link = name == "href" && !value.starts_with('#');
        let address = value.to_ascii_lowercase().replace([' ', '"', '\''], "");
        let outside = address.contains("url(") && !address.contains("url(#");
        if own || skip.contains(&name) || link || outside {
            return;
        }
        out.insert(camel(name), json!(value));
    };
    for attribute in node.attributes() {
        put(attribute.name(), attribute.value());
    }
    // What a style says wins over an attribute, and the element's own style over the file's. What is
    // `!important` wins over both.
    let own = node.attribute("style").unwrap_or_default();
    let mut says: Vec<_> = rules.of(node).chain([own]).flat_map(declared).collect();
    says.sort_by_key(|(.., important)| *important);
    for (name, value, _) in says.into_iter().filter(|(name, ..)| !name.starts_with("--")) {
        put(name, value);
    }
    out
}

/// The names and values of a style, such as `fill: red; stroke: none`, and which are `!important`.
fn declared(style: &str) -> impl Iterator<Item = (&str, &str, bool)> {
    let each = style.split(';').filter_map(|rule| rule.split_once(':'));
    each.map(|(name, value)| {
        let (value, important) = match value.trim().strip_suffix("!important") {
            Some(value) => (value.trim(), true),
            None => (value.trim(), false),
        };
        (name.trim(), value, important)
    })
}

/// The rules of the file's `<style>` that a clip follows: those for a class, an id or a kind of element.
#[derive(Default)]
struct Rules {
    /// The selector and what it says, the ones that win last.
    all: Vec<(String, String)>,
    /// There are others, which are left out.
    others: bool,
}

impl Rules {
    fn read(root: Node) -> Self {
        let mut out = Self::default();
        let styles = root.descendants().filter(|node| node.tag_name().name() == "style");
        for style in styles.filter_map(|node| node.text()) {
            let mut text = String::new();
            for (n, piece) in style.split("/*").enumerate() {
                text += if n == 0 { piece } else { piece.split_once("*/").map_or("", |p| p.1) };
            }
            let mut rest = text.trim_start();
            while !rest.is_empty() {
                let end = rest.find([';', '{']).unwrap_or(rest.len());
                // `@import …;` has no body, and what `@media` holds is for another place.
                if rest.starts_with('@') && !rest[end..].starts_with('{') {
                    out.others = true;
                    rest = rest.get(end + 1..).unwrap_or_default().trim_start();
                    continue;
                }
                let Some(open) = rest.find('{') else {
                    out.others = true;
                    break;
                };
                let mut depth = 0;
                let close = rest[open..].char_indices().find(|(_, c)| {
                    depth += i32::from(*c == '{') - i32::from(*c == '}');
                    *c == '}' && depth == 0
                });
                let close = close.map_or(rest.len(), |(at, _)| open + at);
                let (selectors, says) = (&rest[..open], &rest[open + 1..close]);
                // A brace too many makes the rule after it one that no browser follows.
                let whole = !selectors.contains('}') && !says.contains('{');
                for selector in selectors.split(',').map(str::trim) {
                    let name = selector.strip_prefix(['.', '#']).unwrap_or(selector);
                    let simple = !name.is_empty()
                        && name.chars().all(|c| c.is_alphanumeric() || "-_".contains(c));
                    if simple && whole {
                        out.all.push((selector.to_string(), says.to_string()));
                    } else {
                        out.others = true;
                    }
                }
                rest = rest.get(close + 1..).unwrap_or_default().trim_start();
            }
        }
        // An id wins over a class, and a class over a kind of element. Of the same, the later one wins.
        out.all.sort_by_key(|(selector, _)| match selector.as_bytes().first() {
            Some(b'#') => 2,
            Some(b'.') => 1,
            _ => 0,
        });
        out
    }

    fn of<'a>(&'a self, node: Node<'a, 'a>) -> impl Iterator<Item = &'a str> {
        let fits = move |selector: &str| {
            if let Some(class) = selector.strip_prefix('.') {
                let all = node.attribute("class").unwrap_or_default();
                return all.split_whitespace().any(|name| name == class);
            }
            match selector.strip_prefix('#') {
                Some(id) => node.attribute("id") == Some(id),
                None => node.tag_name().name() == selector,
            }
        };
        self.all.iter().filter(move |(selector, _)| fits(selector)).map(|(_, says)| &**says)
    }
}

/// `stroke-width` as `strokeWidth`.
fn camel(name: &str) -> String {
    let mut parts = name.split('-');
    let mut out = parts.next().unwrap_or_default().to_string();
    for part in parts {
        let mut letters = part.chars();
        out.extend(letters.next().map(|c| c.to_ascii_uppercase()));
        out.push_str(letters.as_str());
    }
    out
}

/// The outline of an element without its transform. Of words, about the room they take.
fn outline(node: Node, tag: &str, look: &Map<String, Value>, words: &[String]) -> Option<BezPath> {
    let n = |name: &str| node.attribute(name).and_then(length).unwrap_or(0.0);
    let flat = |shape: Rect| shape.to_path(0.1);
    let path = match tag {
        "path" => BezPath::from_svg(node.attribute("d")?).ok()?,
        "rect" => flat(Rect::new(n("x"), n("y"), n("x") + n("width"), n("y") + n("height"))),
        "circle" => Circle::new((n("cx"), n("cy")), n("r")).to_path(0.1),
        "ellipse" => Ellipse::new((n("cx"), n("cy")), (n("rx"), n("ry")), 0.0).to_path(0.1),
        "line" => {
            let mut path = BezPath::new();
            path.move_to((n("x1"), n("y1")));
            path.line_to((n("x2"), n("y2")));
            path
        }
        "polyline" | "polygon" => {
            let mut path = BezPath::new();
            for (at, point) in PointsParser::from(node.attribute("points")?).enumerate() {
                match at {
                    0 => path.move_to(point),
                    _ => path.line_to(point),
                }
            }
            if tag == "polygon" {
                path.close_path();
            }
            path
        }
        "text" => {
            let size = look.get("fontSize").and_then(|v| length(v.as_str()?)).unwrap_or(16.0);
            let longest = words.iter().map(|words| words.chars().count()).max()?;
            let wide = longest as f64 * size * 0.55;
            let first = node.descendants().find(|n| n.attribute("x").is_some());
            let x = first.and_then(|n| length(n.attribute("x")?)).unwrap_or(0.0);
            let left = match look.get("textAnchor").and_then(Value::as_str) {
                Some("middle") => x - wide / 2.0,
                Some("end") => x - wide,
                _ => x,
            };
            flat(Rect::new(left, n("y") - size, left + wide, n("y") + size * 0.25))
        }
        _ => return None,
    };
    let bounds = path.bounding_box();
    (!path.elements().is_empty() && bounds.is_finite()).then_some(path)
}

/// An open line as points, or nothing when it closes or has several pieces.
fn points(path: &BezPath) -> Option<Vec<Point>> {
    let mut out: Vec<Point> = Vec::new();
    let (mut starts, mut closed) = (0, false);
    kurbo::flatten(path, 0.25, |element| match element {
        kurbo::PathEl::MoveTo(point) => {
            starts += 1;
            out.push(point);
        }
        kurbo::PathEl::LineTo(point) => out.push(point),
        _ => closed = true,
    });
    (starts == 1 && !closed && out.len() > 1).then_some(out)
}

/// The place of a drawing in a rectangle of the frame: its scale and where its corner comes.
/// `fit` in `canvas/charts/diagram.tsx` is the same.
pub fn fit(drawing: &Drawing, [x, y, width, height]: [f64; 4]) -> Affine {
    let [bx, by, bw, bh] = drawing.frame;
    let scale = (width / bw).min(height / bh);
    let left = x + (width - bw * scale) / 2.0 - bx * scale;
    let top = y + (height - bh * scale) / 2.0 - by * scale;
    Affine::translate((left, top)) * Affine::scale(scale)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FLOW: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100" font-family="Inter">
  <title>Flow</title>
  <g transform="translate(10 0)">
    <g data-anchor="ask-build"><path d="M100 50H190" fill="none" stroke="#7d7a73"/><polygon points="190,46 198,50 190,54"/></g>
    <g data-anchor="ask"><rect x="0" y="30" width="100" height="40" fill="#e6f0fc"/><text x="50" y="55" text-anchor="middle">Ask</text></g>
    <g data-anchor="build" onclick="x()"><rect x="200" y="30" width="100" height="40"/><text x="250" y="55">Build</text></g>
  </g>
</svg>"##;

    #[test]
    fn finds_the_parts_and_when_they_come() {
        let flow = read(FLOW).unwrap();
        let parts: Vec<_> =
            flow.parts.iter().map(|p| (&*p.id, p.turn, p.joins, &*p.words)).collect();
        assert_eq!(
            parts,
            [
                ("ask-build", 0.5, true, ""),
                ("ask", 0.0, false, "Ask"),
                ("build", 1.0, false, "Build")
            ]
        );
        assert_eq!(flow.parts[1].inside, [0.0, 30.0, 100.0, 40.0]);
        assert_eq!(flow.parts[1].on, Rect::new(10.0, 30.0, 110.0, 70.0));
        let centered =
            FLOW.replacen("<svg ", r#"<svg text-anchor="middle" font-style="italic" "#, 1);
        let look = &json!(read(&centered).unwrap())["shapes"][0]["props"];
        assert_eq!((&look["textAnchor"], &look["fontStyle"]), (&json!("middle"), &json!("italic")));
        let text = json!(flow).to_string();
        assert!(text.contains(r#""line":[[100.0,50.0],[190.0,50.0]]"#), "{text}");
        assert!(text.contains("fontFamily") && !text.contains("onclick") && !text.contains("Flow"));
        let center = fit(&flow, [0.0, 0.0, 800.0, 400.0]) * flow.parts[2].on.center();
        assert_eq!(center, Point::new(520.0, 200.0));
    }

    #[test]
    fn follows_the_simple_rules_of_a_style() {
        let text = r##"<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><style>/* a{} */ .box, circle { fill: #eef; stroke: red }
          #one { stroke: blue } rect { fill: green; opacity: 0.5 }</style>
          <rect id="one" class="big box" width="4" height="4" fill="black"/><circle r="2" style="fill: white"/></svg>"##;
        let drawing = read(text).unwrap();
        let props = |n: usize| drawing.shapes[n]["props"].clone();
        assert_eq!(
            (&props(0)["fill"], &props(0)["stroke"], &props(0)["opacity"]),
            (&json!("#eef"), &json!("blue"), &json!("0.5"))
        );
        assert_eq!((&props(1)["fill"], &props(1)["stroke"]), (&json!("white"), &json!("red")));
        assert!(drawing.left_out.is_empty());
        let other = text.replace("#one {", "g > rect {");
        assert_eq!(read(&other).unwrap().left_out, ["style"]);

        let text = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><style>@import url('a.css'); } .a, .box { fill: red } .box { fill: #fff !important }
          @media (prefers-color-scheme: dark) { .a { fill: red } .box { fill: #111; stroke: red } } .a { stroke: blue }</style>
          <rect class="box a" width="4" height="4" style="fill: #ccc"/><circle r="2"/></svg>"##;
        let drawing = read(text).unwrap();
        let props = &drawing.shapes[0]["props"];
        assert_eq!((&props["fill"], &props["stroke"]), (&json!("#fff"), &json!("blue")));
        assert_eq!(drawing.left_out, ["style"]);
    }

    #[test]
    fn takes_over_nothing_that_runs_or_loads() {
        let text = r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10">
          <script>alert(1)</script><style>@import "https://a.example/x.css"</style>
          <image href="https://a.example/x.png"/><foreignObject><p>hi</p></foreignObject>
          <a href="https://a.example"><rect width="4" height="4" fill="url(https://a.example/#x)" style="stroke: URL( 'https://a.example/y' ); opacity: 0.5"/></a>
          <use xlink:href="other.svg#x"/><rect width="2" height="2" fill="url(#g)"/></svg>"##;
        let drawing = read(text).unwrap();
        let out = json!(drawing).to_string();
        assert!(
            !out.contains("a.example") && !out.contains("other.svg") && !out.contains("alert"),
            "{out}"
        );
        assert!(out.contains("url(#g)") && out.contains(r#""opacity":"0.5""#), "{out}");
        assert_eq!(drawing.left_out, ["style", "script", "image", "foreignObject"]);
    }

    #[test]
    fn says_what_is_wrong_with_a_file() {
        for (text, why) in [
            ("nope", "is not an SVG file"),
            ("<html/>", "is not an SVG file"),
            ("<svg xmlns=\"http://www.w3.org/2000/svg\"><g/></svg>", "how large"),
            ("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"/>", "nothing in it"),
        ] {
            assert!(read(text).unwrap_err().contains(why), "{text}");
        }
    }
}
