//! Captions: `captions/<language>.json`. Their times count from the start of their scene, so they stay
//! with it when scenes change places or lengths. SRT and WebVTT count from the start of the clip, and
//! are read and written here.

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::{Clip, Extra, ReadError, millis, read_versioned};

/// The version of the file that this reads and writes.
pub const CAPTIONS_VERSION: u32 = 1;
/// The shortest a caption can be, in milliseconds.
const SHORTEST: u64 = 100;

/// What is said at one moment of a scene.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Caption {
    pub scene: String,
    /// Seconds from the start of the scene.
    pub at: f64,
    pub until: f64,
    pub text: String,
    /// Claude wrote it and nobody has looked at it yet.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub check: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

/// A caption by its time in the whole clip, in milliseconds, as other programs have them.
#[derive(Clone, Debug, PartialEq)]
pub struct Subtitle {
    pub from: u64,
    pub to: u64,
    pub text: String,
}

/// The file of the captions in a language.
pub fn captions_file(language: &str) -> String {
    format!("captions/{language}.json")
}

/// The language of a captions file, by its path in the clip.
pub fn captions_language(path: &str) -> Option<&str> {
    let name = path.strip_prefix("captions/")?.strip_suffix(".json")?;
    is_language(name).then_some(name)
}

/// Whether this can name a language, such as `en` or `pt-BR`.
pub fn is_language(code: &str) -> bool {
    let mut parts = code.split('-');
    let letters = |part: &str| part.bytes().all(|b| b.is_ascii_alphabetic());
    let first = parts.next().is_some_and(|it| (2..=3).contains(&it.len()) && letters(it));
    first
        && parts
            .all(|it| (1..=8).contains(&it.len()) && it.bytes().all(|b| b.is_ascii_alphanumeric()))
}

pub fn read_captions(text: &str) -> Result<Vec<Caption>, ReadError> {
    let mut json = read_versioned(text.as_bytes(), CAPTIONS_VERSION)?;
    serde_json::from_value(json["cues"].take()).map_err(|e| ReadError::Broken(e.to_string()))
}

/// The file with these captions in the order they show, one on each line, so that a change is a small
/// one in git.
pub fn write_captions(captions: &[Caption], clip: &Clip) -> String {
    let mut all = captions.to_vec();
    let place = |scene: &str| clip.scenes.iter().position(|it| it.id == scene);
    all.sort_by_key(|it| (place(&it.scene).unwrap_or(usize::MAX), millis(it.at)));
    let seconds = |at: f64| match millis(at) {
        whole if whole % 1000 == 0 => json!(whole / 1000),
        part => json!(part as f64 / 1000.0),
    };
    let lines: Vec<String> = all
        .iter()
        .map(|it| {
            let mut line = json!(it);
            (line["at"], line["until"]) = (seconds(it.at), seconds(it.until));
            format!("    {line}")
        })
        .collect();
    let lines = match lines.is_empty() {
        true => "[]".into(),
        false => format!("[\n{}\n  ]", lines.join(",\n")),
    };
    format!("{{\n  \"version\": {CAPTIONS_VERSION},\n  \"cues\": {lines}\n}}\n")
}

/// When each scene that plays starts and ends, in milliseconds.
fn scenes(clip: &Clip) -> impl Iterator<Item = (&str, u64, u64)> {
    let mut at = 0;
    clip.scenes.iter().filter(|scene| !scene.hidden).map(move |scene| {
        let from = at;
        at += millis(scene.seconds);
        (&*scene.id, from, at)
    })
}

/// Give subtitles to the scenes that play then. One that goes on over the end of a scene is one in
/// each. What comes after the clip is over is left out.
pub fn into_scenes(subtitles: &[Subtitle], clip: &Clip) -> Vec<Caption> {
    let mut out = Vec::new();
    for (scene, start, end) in scenes(clip) {
        for it in subtitles {
            let (from, to) = (it.from.max(start), it.to.min(end));
            // A sliver at a cut would only flash.
            if to < from + SHORTEST || (it.to > it.from + 500 && to < from + 250) {
                continue;
            }
            out.push(Caption {
                scene: scene.into(),
                at: (from - start) as f64 / 1000.0,
                until: (to - start) as f64 / 1000.0,
                text: it.text.clone(),
                check: false,
                extra: Extra::new(),
            });
        }
    }
    out
}

/// Captions by their time in the clip, or in one scene of it. The two halves of one that a cut went
/// through are one again.
pub fn subtitles(captions: &[Caption], clip: &Clip, only: Option<&str>) -> Vec<Subtitle> {
    let one = only.and_then(|id| clip.scene(id)).map(|it| (&*it.id, 0, millis(it.seconds)));
    let spans: Vec<_> = match only {
        Some(_) => one.into_iter().collect(),
        None => scenes(clip).collect(),
    };
    let mut out: Vec<Subtitle> = Vec::new();
    for (scene, start, end) in spans {
        let mut mine: Vec<&Caption> = captions.iter().filter(|it| it.scene == scene).collect();
        mine.sort_by_key(|it| millis(it.at));
        for it in mine {
            let (from, to) = (start + millis(it.at), (start + millis(it.until)).min(end));
            if to <= from || it.text.trim().is_empty() {
                continue;
            }
            match out.last_mut() {
                Some(last) if last.to == from && from == start && last.text == it.text => {
                    last.to = to;
                }
                _ => out.push(Subtitle { from, to, text: it.text.trim().into() }),
            }
        }
    }
    out
}

/// Read an SRT or WebVTT file. The two differ little, and so do the mistakes in them, so one reader
/// takes both. The error is a sentence.
pub fn read_subtitles(text: &str) -> Result<Vec<Subtitle>, String> {
    let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n").replace('\r', "\n");
    // Some programs put spaces in the empty line between two.
    let mut blocks = vec![Vec::new()];
    for line in text.lines() {
        match line.trim().is_empty() {
            true => blocks.push(Vec::new()),
            false => blocks.last_mut().expect("there is one").push(line),
        }
    }
    let mut out = Vec::new();
    for block in blocks {
        let mut lines = block.into_iter().skip_while(|line| !line.contains("-->"));
        let Some(times) = lines.next() else { continue };
        let (from, rest) = times.split_once("-->").expect("it was just found");
        let to = rest.split_whitespace().next().unwrap_or_default();
        let (Some(from), Some(to)) = (moment(from), moment(to)) else {
            return Err(format!("This is not a time: {}", times.trim()));
        };
        let words = lines.map(|line| plain(line.trim())).collect::<Vec<_>>().join("\n");
        if to > from && !words.trim().is_empty() {
            out.push(Subtitle { from, to, text: words.trim().into() });
        }
    }
    if out.is_empty() {
        return Err("There are no captions in it. It has to be an SRT or WebVTT file.".into());
    }
    out.sort_by_key(|it| it.from);
    Ok(out)
}

/// `1:02:03,400`, `02:03.400` or `3.4`, in milliseconds.
fn moment(text: &str) -> Option<u64> {
    let text = text.trim().replace(',', ".");
    let mut out = 0.0;
    let parts: Vec<&str> = text.split(':').collect();
    if parts.len() > 3 {
        return None;
    }
    for part in parts {
        let part: f64 = part.trim().parse().ok().filter(|n| (0.0..1e6).contains(n))?;
        out = out * 60.0 + part;
    }
    Some(millis(out))
}

/// Words without the tags that style them (`<i>`, `<v Ada>`, `{\an8}`), and with their characters
/// written out.
fn plain(line: &str) -> String {
    let mut out = String::new();
    let mut rest = line;
    while let Some(at) = rest.find(['<', '{']) {
        out.push_str(&rest[..at]);
        let tag = &rest[at..];
        let named = tag[1..].starts_with(|c: char| c.is_ascii_alphanumeric() || "/\\".contains(c));
        let close = if tag.starts_with('<') { '>' } else { '}' };
        // A brace on its own is one that somebody wrote.
        let styled = named && (tag.starts_with('<') || tag.starts_with("{\\"));
        match tag.find(close).filter(|_| styled) {
            Some(end) => rest = &tag[end + 1..],
            None => {
                out.push_str(&tag[..1]);
                rest = &tag[1..];
            }
        }
    }
    out.push_str(rest);
    let named = [("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " "), ("&lrm;", ""), ("&rlm;", "")];
    let out = named.iter().fold(out, |out, (name, c)| out.replace(name, c));
    out.replace("&amp;", "&")
}

fn time(at: u64, point: char) -> String {
    let (h, m, s) = (at / 3_600_000, at / 60_000 % 60, at / 1000 % 60);
    format!("{h:02}:{m:02}:{s:02}{point}{:03}", at % 1000)
}

/// Text that cannot end its own caption.
fn body(text: &str) -> String {
    let lines = text.lines().map(str::trim).filter(|line| !line.is_empty());
    lines.collect::<Vec<_>>().join("\n").replace("-->", "→")
}

pub fn srt(subtitles: &[Subtitle]) -> String {
    let one = |(n, it): (usize, &Subtitle)| {
        let (from, to) = (time(it.from, ','), time(it.to, ','));
        format!("{}\n{from} --> {to}\n{}\n", n + 1, body(&it.text))
    };
    subtitles.iter().enumerate().map(one).collect::<Vec<_>>().join("\n")
}

pub fn vtt(subtitles: &[Subtitle]) -> String {
    let one = |it: &Subtitle| {
        let text = body(&it.text).replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        format!("\n{} --> {}\n{text}\n", time(it.from, '.'), time(it.to, '.'))
    };
    format!("WEBVTT\n{}", subtitles.iter().map(one).collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip() -> Clip {
        let scenes = json!([
            { "id": "a", "name": "A", "seconds": 4 },
            { "id": "off", "name": "Off", "seconds": 9, "hidden": true },
            { "id": "b", "name": "B", "seconds": 2.5 },
        ]);
        Clip::from_json(json!({ "version": 1, "title": "T", "scenes": scenes })).unwrap()
    }

    fn one(from: u64, to: u64, text: &str) -> Subtitle {
        Subtitle { from, to, text: text.into() }
    }

    #[test]
    fn reads_what_programs_write() {
        let srt = "\u{feff}1\r\n00:00:00,200 --> 00:00:04,000\r\n<i>A new</i> starter\r\n{\\an8}waits.\r\n\r\n2\r\n00:01:04,000 --> 00:01:05,5\r\n5 < 6 {ok}\r\n";
        assert_eq!(
            read_subtitles(srt).unwrap(),
            [one(200, 4000, "A new starter\nwaits."), one(64_000, 65_500, "5 < 6 {ok}")]
        );
        let vtt = "WEBVTT - days\n\nNOTE not said\n\nSTYLE\n::cue { color: red }\n\nfirst\n00:00.200 --> 00:04.000 line:80% align:start\n<v Ada>Tom &amp; Jo &lt;3\n \n00:05.000 --> 00:04.000\nbackwards\n";
        assert_eq!(read_subtitles(vtt).unwrap(), [one(200, 4000, "Tom & Jo <3")]);
        assert!(read_subtitles("Hello").unwrap_err().contains("no captions"));
        assert!(read_subtitles("1\nsoon --> later\nHi").unwrap_err().contains("not a time"));
    }

    #[test]
    fn gives_each_scene_its_own_and_puts_them_together_again() {
        let clip = clip();
        let all = [one(500, 3000, "One"), one(3000, 5000, "Over the cut"), one(8000, 9000, "Late")];
        let captions = into_scenes(&all, &clip);
        let said: Vec<_> =
            captions.iter().map(|it| (&*it.scene, it.at, it.until, &*it.text)).collect();
        assert_eq!(
            said,
            [
                ("a", 0.5, 3.0, "One"),
                ("a", 3.0, 4.0, "Over the cut"),
                ("b", 0.0, 1.0, "Over the cut")
            ]
        );
        assert_eq!(subtitles(&captions, &clip, None), all[..2]);
        assert_eq!(subtitles(&captions, &clip, Some("b")), [one(0, 1000, "Over the cut")]);
    }

    #[test]
    fn writes_files_that_read_the_same() {
        let all = [one(200, 4000, "Tom & Jo\n<3"), one(3_723_004, 3_724_000, "Two")];
        assert_eq!(read_subtitles(&vtt(&all)).unwrap(), all);
        assert_eq!(read_subtitles(&srt(&all)).unwrap(), all);
        assert!(
            srt(&all)
                .starts_with("1\n00:00:00,200 --> 00:00:04,000\nTom & Jo\n<3\n\n2\n01:02:03,004")
        );
        let mut captions = into_scenes(&[one(4100, 5000, "Later"), one(0, 1500, "First")], &clip());
        captions.reverse();
        captions[0].check = true;
        let text = write_captions(&captions, &clip());
        assert_eq!(
            text,
            "{\n  \"version\": 1,\n  \"cues\": [\n    {\"scene\":\"a\",\"at\":0,\"until\":1.5,\"text\":\"First\"},\n    {\"scene\":\"b\",\"at\":0.1,\"until\":1,\"text\":\"Later\",\"check\":true}\n  ]\n}\n"
        );
        assert_eq!(write_captions(&read_captions(&text).unwrap(), &clip()), text);
        assert!(read_captions("{\"version\":2,\"cues\":[]}").is_err());
    }

    #[test]
    fn knows_languages() {
        for good in ["en", "pt-BR", "zh-Hant-TW", "gsw"] {
            assert_eq!(captions_language(&captions_file(good)), Some(good));
        }
        for bad in ["", "english", "e", "en_US", "en-", "../x"] {
            assert!(!is_language(bad), "{bad}");
        }
    }
}
