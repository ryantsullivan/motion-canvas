//! The title in a slide file of deck-canvas, `slides/<id>.html`: its element in the zone `title`, or its
//! first `h1`. The format is that canvas's own (`docs/SLIDES.md` there), so nothing else of it is read
//! here, and a file that is not quite right still gives the title it has.

/// Tags that stand in a line of words. Any other begins a new line.
const INLINE: [&str; 6] = ["span", "b", "strong", "i", "em", "a"];
/// Tags with nothing in them, which nothing closes.
const EMPTY: [&str; 14] = [
    "br", "img", "col", "area", "base", "embed", "hr", "input", "link", "meta", "param", "source",
    "track", "wbr",
];
/// Tags that hold data or cells, and never a line of words.
const NO_WORDS: [&str; 6] = ["chart", "table", "other", "diagram", "block", "connector"];

/// A piece of the file.
enum Piece<'a> {
    Words(&'a str),
    /// The name in lower case, the attributes as they are written, and whether more can be in it.
    Open(String, &'a str, bool),
    Close(String),
}

/// The title's element while it is read.
struct Title {
    words: String,
    /// How many tags are open in it, with its own.
    depth: usize,
    /// It is an `h1`, or a list, and not a box that can also hold other elements.
    line: bool,
    /// Bare paragraphs stand in it, which are its words only beside a list.
    paragraphs: bool,
    list: bool,
    /// It is the element in the zone `title`, which goes before any other `h1`.
    zone: bool,
    /// Nobody may have written in it yet, so its words can be a hint.
    waiting: bool,
}

impl Title {
    fn at(tag: &str, attributes: &str) -> Option<Self> {
        let zone = attribute(attributes, "data-zone").is_some_and(|it| it == "title");
        (tag == "h1" || zone && !NO_WORDS.contains(&tag)).then(|| Self {
            words: String::new(),
            depth: 1,
            line: ["h1", "ul"].contains(&tag),
            paragraphs: false,
            list: false,
            zone,
            waiting: zone && attribute(attributes, "data-waiting").is_some(),
        })
    }

    /// Its words, unless it is empty or only says what goes there.
    fn found(&self) -> Option<String> {
        if self.paragraphs && !self.list {
            return None;
        }
        line(&self.words).filter(|words| !(self.waiting && words == "Title"))
    }
}

/// The words of the title, in one line. `None` when it has none.
pub fn read(html: &str) -> Option<String> {
    let mut rest = html;
    let mut title: Option<Title> = None;
    let mut other = None;
    while let Some(piece) = next(&mut rest) {
        if let (Some(it), Piece::Open(tag, attributes, _)) = (&mut title, &piece)
            && !it.line
        {
            let bare = attributes.trim().is_empty();
            match &**tag {
                "br" | "wbr" => {}
                "p" if bare => it.paragraphs = true,
                "ul" if bare => it.list = true,
                "li" if it.list => {}
                tag if INLINE.contains(&tag) && attribute(attributes, "id").is_none() => {}
                // A box that arranges other elements has no words of its own. One of those can be
                // the title.
                _ => title = None,
            }
        }
        let Some(it) = &mut title else {
            if let Piece::Open(tag, attributes, true) = piece {
                title = Title::at(&tag, attributes);
            }
            continue;
        };
        match piece {
            Piece::Words(more) => it.words.push_str(&unescape(more)),
            Piece::Open(tag, _, holds) => {
                if !INLINE.contains(&&*tag) && tag != "wbr" {
                    it.words.push(' ');
                }
                it.depth += usize::from(holds);
            }
            Piece::Close(tag) => {
                if EMPTY.contains(&&*tag) {
                    continue;
                }
                if !INLINE.contains(&&*tag) {
                    it.words.push(' ');
                }
                it.depth -= 1;
                if it.depth == 0 {
                    match it.found() {
                        Some(found) if it.zone => return Some(found),
                        found => other = other.or(found),
                    }
                    // There can be another.
                    title = None;
                }
            }
        }
    }
    let last = title.and_then(|it| Some((it.zone, it.found()?)));
    match last {
        Some((true, found)) => Some(found),
        last => other.or(last.map(|(_, found)| found)),
    }
}

/// The words with one space between them. What only tells where a line may break is not one of them.
fn line(words: &str) -> Option<String> {
    let words = words.replace(['\u{2060}', '\u{200b}', '\u{ad}'], "");
    let line = words.split_whitespace().collect::<Vec<_>>().join(" ");
    (!line.is_empty()).then_some(line)
}

/// Take the next piece off `rest`.
fn next<'a>(rest: &mut &'a str) -> Option<Piece<'a>> {
    loop {
        let all = *rest;
        let is_tag =
            |after: &str| after.starts_with(|c: char| c.is_ascii_alphabetic() || "/!".contains(c));
        let Some(tag) = all.strip_prefix('<').filter(|after| is_tag(after)) else {
            let first = all.chars().next()?.len_utf8();
            let end = all[first..].find('<').map_or(all.len(), |at| first + at);
            let (words, after) = all.split_at(end);
            *rest = after;
            return Some(Piece::Words(words));
        };
        if let Some(comment) = tag.strip_prefix("!--") {
            *rest = comment.split_once("-->").map_or("", |(_, after)| after);
            continue;
        }
        let end = end_of_tag(tag);
        let inside = &tag[..end];
        *rest = tag.get(end + 1..).unwrap_or_default();
        if inside.starts_with('!') {
            continue;
        }
        let (closes, inside) = match inside.strip_prefix('/') {
            Some(inside) => (true, inside),
            None => (false, inside),
        };
        let name = inside.find(|c: char| !c.is_ascii_alphanumeric()).unwrap_or(inside.len());
        let (name, attributes) = inside.split_at(name);
        let name = name.to_ascii_lowercase();
        let holds = !closed(attributes) && !EMPTY.contains(&&*name);
        if closes {
            return Some(Piece::Close(name));
        }
        // Rules of style can have any sign in them.
        if holds && (name == "style" || name == "script") {
            let close = format!("</{name}");
            let is_close = |at: &usize| {
                let there = rest.get(*at..at + close.len());
                there.is_some_and(|it| it.eq_ignore_ascii_case(&close))
            };
            let at = rest.match_indices("</").map(|(at, _)| at).find(is_close);
            *rest = at.map_or("", |at| &rest[at..]);
            // Its end is of no interest either.
            *rest = rest.split_once('>').map_or("", |(_, after)| after);
            continue;
        }
        return Some(Piece::Open(name, attributes, holds));
    }
}

/// Where the `>` is that ends a tag. One in quotes does not.
fn end_of_tag(tag: &str) -> usize {
    let mut quote = None;
    for (at, c) in tag.char_indices() {
        match (quote, c) {
            (None, '>') => return at,
            (None, '"' | '\'') => quote = Some(c),
            (Some(open), _) if open == c => quote = None,
            _ => {}
        }
    }
    tag.len()
}

/// Whether a tag ends in `/>`. A value without quotes can end in `/` too, and that closes nothing.
fn closed(attributes: &str) -> bool {
    attributes.strip_suffix('/').is_some_and(|before| {
        let last = before.rsplit(char::is_whitespace).next().unwrap_or_default();
        let value = last.split_once('=').map_or("", |(_, value)| value);
        value.is_empty() && !last.ends_with('=') || value.ends_with(['"', '\''])
    })
}

fn attribute(attributes: &str, name: &str) -> Option<String> {
    let mut rest = attributes;
    loop {
        rest = rest.trim_start_matches(|c: char| c.is_whitespace() || c == '/');
        if rest.is_empty() {
            return None;
        }
        let end = rest.find(|c: char| c.is_whitespace() || c == '=' || c == '/');
        // One that begins with `=` is written wrong, and is passed over.
        let (found, after) = rest.split_at(end.unwrap_or(rest.len()).max(1));
        let (value, after) = match after.trim_start().strip_prefix('=').map(str::trim_start) {
            None => ("", after),
            Some(value) => match value.chars().next().filter(|c| matches!(c, '"' | '\'')) {
                Some(quote) => value[1..].split_once(quote).unwrap_or((&value[1..], "")),
                None => value.split_at(value.find(char::is_whitespace).unwrap_or(value.len())),
            },
        };
        if found.eq_ignore_ascii_case(name) {
            return Some(unescape(value));
        }
        rest = after;
    }
}

/// Text with each character that is written as `&name;` or `&#number;` as itself.
fn unescape(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at + 1..];
        let found = rest.split_once(';').and_then(|(name, after)| Some((character(name)?, after)));
        let (c, after) = found.unwrap_or(('&', rest));
        out.push(c);
        rest = after;
    }
    out.push_str(rest);
    out
}

/// The names that deck-canvas reads.
fn character(name: &str) -> Option<char> {
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => '\u{a0}',
        "ndash" => '–',
        "mdash" => '—',
        "hellip" => '…',
        "rarr" => '→',
        "middot" => '·',
        "bull" => '•',
        _ => {
            let number = name.strip_prefix('#')?;
            let code = match number.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => number.parse().ok()?,
            };
            char::from_u32(code)?
        }
    })
}

#[cfg(test)]
mod tests {
    use super::read;

    #[test]
    fn finds_the_title_of_a_slide() {
        for (html, title) in [
            (
                r#"<section><h1 id="t" data-zone="title">People keep <b>the decision</b></h1></section>"#,
                "People keep the decision",
            ),
            // The words of the title are not always an `h1`, and other zones come before it.
            (
                r#"<section><p data-zone='kicker'>Not this</p><P id=t data-zone=title>This &amp; <i>that</i></P></section>"#,
                "This & that",
            ),
            ("<section>\n<h1>Two\n  lines<br>of&nbsp;it&#33;</h1></section>", "Two lines of it!"),
            (
                r#"<section><div data-zone="title"><p>One</p><p>Two</p></div><h1>Three</h1></section>"#,
                "Three",
            ),
            (
                r#"<section><div data-zone="title" style="display:flex"><span id="k">Q3</span><h1 id="t">Paid in two days</h1></div></section>"#,
                "Paid in two days",
            ),
            (
                r#"<section><chart data-zone="title">A, 1</chart><h1>Under a chart</h1></section>"#,
                "Under a chart",
            ),
            (
                r#"<section><div data-zone="title"><p>Lead</p><ul><li>one</li><li>two</li></ul></div></section>"#,
                "Lead one two",
            ),
            // Nobody has written in the first.
            (
                r#"<section><h1 data-zone="title" data-waiting>Title</h1><h1>Written</h1></section>"#,
                "Written",
            ),
            (r#"<h1 data-zone="title" data-waiting>Title of Q3</h1>"#, "Title of Q3"),
            // Tags that nothing closes, or that close themselves.
            ("<h1>Straight<wbr>through <input>work</h1><p>Body</p>", "Straightthrough work"),
            (
                r#"<h1/><h1><span data-icon="check"/>Pay <b class=a/>claims</b> faster</h1><p>Body</p>"#,
                "Pay claims faster",
            ),
            // An empty box is no title.
            (
                r#"<section><p data-zone="title"> </p><h1>The first with words</h1></section>"#,
                "The first with words",
            ),
            // Signs that are no tags.
            (
                r#"<!DOCTYPE html><!-- <h1>Old</h1> --><section><style>.a > .b::after { content: "<h1>x</h1>" }</STYLE><chart exhibit="a > b <h1>c">A, 1</chart><h1>5 * 3 & more</h1></section>"#,
                "5 * 3 & more",
            ),
            ("<h1>Cost < 5% & <b>less</b></h1><p>Body</p>", "Cost < 5% & less"),
            // The zone goes before a number that is large.
            (
                r#"<h1 data-zone="kicker">42%</h1><p data-zone="title">Fewer days to wait</p>"#,
                "Fewer days to wait",
            ),
            (r#"<h1>First</h1><h1>Second</h1><p data-zone="title"></p>"#, "First"),
            // Cut short, as while it is being written.
            ("<section><h1>Half a ti", "Half a ti"),
        ] {
            assert_eq!(read(html).as_deref(), Some(title), "{html}");
        }
        for html in [
            "",
            "<",
            "<section",
            "</",
            "&",
            "<section><h2>Under it</h2></section>",
            "<p =x data-zone=\"titles\">a</p>",
            "<h1>&#0;</h1",
            "é<é>é</é>",
        ] {
            let found = read(html);
            assert!(found.is_none() || html.contains("&#0"), "{html}: {found:?}");
        }
    }
}
