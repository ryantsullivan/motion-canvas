//! Letters that the kit's fonts do not have: of other scripts, symbols and emoji. Open fonts for them ship in
//! `letters/`, cut into small files by the characters in them, and a clip takes only the files it needs. The
//! page and the renderer get the same ones, so that a clip exports as it plays.

use std::{collections::BTreeSet, path::PathBuf, sync::LazyLock};

use canvas_motion::FontFace;
use serde::Deserialize;

/// The family that these files are one font of.
pub const FAMILY: &str = "Letters";

/// Letters below this are in every font that a kit would have, and cost no look.
const PLAIN: char = '\u{250}';

/// One file.
#[derive(Deserialize)]
struct Sheet {
    file: String,
    /// `jp`, `arabic`, `emoji` and so on. `sans` has Greek, Cyrillic and the like.
    script: String,
    /// The characters that it can have, as first and last.
    has: Vec<(u32, u32)>,
}

impl Sheet {
    fn may_have(&self, letter: char) -> bool {
        let letter = u32::from(letter);
        self.has.iter().any(|&(first, last)| (first..=last).contains(&letter))
    }
}

/// The folder of them beside the binary, or in the repository around a development build.
static SHEETS: LazyLock<Option<(PathBuf, Vec<Sheet>)>> = LazyLock::new(|| {
    let exe = std::env::current_exe().ok()?;
    let folder = exe.ancestors().skip(1).map(|dir| dir.join("letters"));
    let folder = folder.into_iter().find(|dir| dir.join("letters.json").is_file())?;
    let list = std::fs::read(folder.join("letters.json")).ok()?;
    Some((folder, serde_json::from_slice(&list).ok()?))
});

/// A file that a text needs, with the characters that come from it.
#[derive(Clone, Debug)]
pub struct Letters {
    pub face: FontFace,
    pub range: String,
}

/// The files for all that these fonts cannot write in a text.
pub fn needed(fonts: &[FontFace], text: &str) -> Vec<Letters> {
    let Some((folder, sheets)) = &*SHEETS else { return Vec::new() };
    let some: BTreeSet<char> = text.chars().filter(|&letter| letter >= PLAIN).collect();
    if some.is_empty() {
        return Vec::new();
    }
    let some: String = some.into_iter().collect();
    let gone = canvas_motion::unwritten(fonts, &some).unwrap_or_default();
    let mut order: Vec<&'static Sheet> = sheets.iter().collect();
    // Chinese, Japanese and Korean share characters and draw them each in their own way.
    let ours = main_script(&some);
    order.sort_by_key(|sheet| sheet.script != ours);

    let mut files: Vec<(&str, FontFace, BTreeSet<char>)> = Vec::new();
    let mut left: BTreeSet<char> = gone.chars().collect();
    // Take from a file what it really has of these, since its list says only what it can have.
    let mut take = |sheet: &'static Sheet, wanted: &str, whole: bool, left: &mut BTreeSet<char>| {
        let had = files.iter().position(|(file, ..)| *file == sheet.file);
        let at = had.unwrap_or_else(|| {
            let data = std::fs::read(folder.join(&sheet.file)).unwrap_or_default();
            // One that comes in a single weight stands in for all, on the page as in a video.
            let face = FontFace { family: FAMILY.into(), weight: (100, 900), italic: false, data };
            files.push((&sheet.file, face, BTreeSet::new()));
            files.len() - 1
        });
        let (_, face, mine) = &mut files[at];
        let without = canvas_motion::unwritten(std::slice::from_ref(face), wanted);
        let without = without.unwrap_or_else(|_| wanted.into());
        for letter in wanted.chars().filter(|letter| !without.contains(*letter)) {
            // An emoji is written with one font, or its characters show side by side.
            if left.remove(&letter) || (whole && letter >= PLAIN) {
                mine.insert(letter);
            }
        }
    };
    let emoji: BTreeSet<&str> =
        canvas_motion::emoji(text).into_iter().map(|at| &text[at]).collect();
    // The files of those that are made of the most come first, since a file has all parts of what it joins.
    let mut emoji: Vec<_> = emoji.into_iter().collect();
    emoji.sort_by_key(|emoji| std::cmp::Reverse(emoji.chars().count()));
    for emoji in emoji {
        let whole = |sheet: &&Sheet| emoji.chars().all(|letter| sheet.may_have(letter));
        let of_emoji = sheets.iter().filter(|sheet| sheet.script == EMOJI);
        if let Some(sheet) = of_emoji.into_iter().find(whole) {
            take(sheet, emoji, true, &mut left);
        }
    }
    for sheet in order {
        let wanted: String = left.iter().filter(|&&letter| sheet.may_have(letter)).collect();
        if !wanted.is_empty() {
            take(sheet, &wanted, false, &mut left);
        }
    }
    files.retain(|(.., mine)| !mine.is_empty());
    // Emoji come last, and among them the ones that are joined: a page and the renderer both look there first
    // for an emoji, and a sign such as a heart is drawn as a letter where nobody asked for a picture.
    let drawn = files.iter().take_while(|(file, ..)| file.contains(EMOJI)).count();
    files[..drawn].reverse();
    files.rotate_left(drawn);
    let range = |mine: BTreeSet<char>| {
        let mine: Vec<_> = mine.iter().map(|&it| format!("U+{:X}", u32::from(it))).collect();
        mine.join(",")
    };
    files.into_iter().map(|(_, face, mine)| Letters { face, range: range(mine) }).collect()
}

const EMOJI: &str = "emoji";

/// Which of the three a text is in: only Japanese has kana, and only Korean has hangul.
fn main_script(text: &str) -> &'static str {
    let any = |first: char, last: char| text.chars().any(|letter| (first..=last).contains(&letter));
    if any('\u{3040}', '\u{30ff}') {
        "jp"
    } else if any('\u{1100}', '\u{11ff}') || any('\u{ac00}', '\u{d7af}') {
        "kr"
    } else {
        "sc"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn left(text: &str) -> String {
        let faces: Vec<_> = needed(&[], text).into_iter().map(|it| it.face).collect();
        let some: String = text.chars().filter(|&it| it >= PLAIN).collect();
        canvas_motion::unwritten(&faces, &some).unwrap()
    }

    #[test]
    fn many_scripts_symbols_and_emoji_can_be_written() {
        for text in [
            "Ελληνικά",
            "Кириллица",
            "Tiếng Việt",
            "العربية",
            "עברית",
            "हिन्दी",
            "ไทย",
            "বাংলা",
            "தமிழ்",
            "简体中文",
            "今日は皮、春には土",
            "한국어",
            "ქართული",
            "✓ ★ ☀ ≤ ∑ → ⇒ ♥",
            "🎉 👩‍🚀 🇫🇷 👍🏽 ❤️ ✅ 🏴‍☠️",
        ] {
            assert_eq!(left(text), "", "{text}");
        }
    }

    #[test]
    fn a_text_takes_only_the_files_it_needs() {
        assert!(needed(&[], "Plain words, naïve café").is_empty());
        assert_eq!(needed(&[], "👩‍🚀").len(), 1);
        let japanese = needed(&[], "直す");
        let bytes: usize = japanese.iter().map(|it| it.face.data.len()).sum();
        assert!(bytes < 300_000, "{bytes}");
        assert!(japanese.iter().any(|it| it.range.contains("U+76F4")), "{japanese:?}");
        let files = |text| needed(&[], text).into_iter().map(|it| it.face.data).collect::<Vec<_>>();
        assert!(!files("直").iter().any(|it| files("直す").contains(it)));
    }
}
