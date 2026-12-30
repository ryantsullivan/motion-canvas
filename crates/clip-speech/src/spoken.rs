//! Captions from what was heard. A person reads two short lines at a time, so a long line is cut where a
//! sentence or a clause ends, and the parts share its time by their length.

use serde::{Deserialize, Serialize};

use crate::Line;

/// The most characters of a caption: two lines.
const MOST: usize = 76;
/// The longest that one stays, in seconds.
const LONGEST: f64 = 6.0;
/// The shortest that one stays, where the next leaves room.
const SHORTEST: f64 = 1.0;

/// A caption, by its time in the recording.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Said {
    pub at: f64,
    pub until: f64,
    pub text: String,
}

pub fn spoken(lines: &[Line]) -> Vec<Said> {
    let mut out: Vec<Said> = Vec::new();
    for line in lines {
        let long = line.until - line.at;
        let whole = letters(&line.text) as f64;
        let most = MOST.min(((whole * LONGEST / long.max(0.01)) as usize).max(24));
        let parts = cut(&line.text, most);
        let all: usize = parts.iter().map(|part| letters(part)).sum();
        let mut before = 0;
        let mut time = |letters: usize| {
            before += letters;
            line.at + long * before as f64 / all.max(1) as f64
        };
        for text in parts {
            let (at, until) = (time(0), time(letters(&text)));
            out.push(Said { at, until, text });
        }
    }
    for n in 0..out.len() {
        let room = out.get(n + 1).map_or(f64::MAX, |next| next.at);
        let it = &mut out[n];
        // One word would flash by.
        it.until = it.until.max(it.at + SHORTEST).min(room).max(it.until.min(room));
    }
    out
}

fn letters(text: &str) -> usize {
    text.chars().count()
}

/// Cut a text into parts of at most `most` characters.
fn cut(text: &str, most: usize) -> Vec<String> {
    let text = text.trim();
    if letters(text) <= most {
        return vec![text.to_string()];
    }
    // As few parts as it takes, of about the same length.
    let parts = letters(text).div_ceil(most);
    let ideal = letters(text) / parts;
    let mut best: Option<(usize, usize)> = None;
    let mut before = None;
    for (count, (at, c)) in text.char_indices().enumerate() {
        let last = before.replace(c);
        // Some languages write without spaces.
        let wide = |c: char| matches!(c, '\u{3000}'..='\u{9fff}' | '\u{e00}'..='\u{e7f}' | '\u{ff00}'..='\u{ffef}');
        let Some(last) = last.filter(|last| c == ' ' || (wide(*last) && wide(c))) else { continue };
        if count > most {
            break;
        }
        let pause = match last {
            '.' | '!' | '?' | '。' | '！' | '？' => 0,
            ',' | ';' | ':' | '—' | '–' | '、' | '，' => 8,
            _ => 20,
        };
        let cost = count.abs_diff(ideal) + pause;
        if best.is_none_or(|(least, _)| cost < least) {
            best = Some((cost, at));
        }
    }
    // One word that is longer than all of it is cut anywhere.
    let at = best.map(|(_, at)| at);
    let at = at.or_else(|| text.char_indices().nth(most).map(|(at, _)| at)).unwrap_or(text.len());
    let (first, rest) = text.split_at(at);
    let mut out = vec![first.trim().to_string()];
    out.extend(cut(rest, most));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(at: f64, until: f64, text: &str) -> Line {
        Line { at, until, text: text.into() }
    }

    #[test]
    fn cuts_where_a_sentence_or_a_clause_ends() {
        let text = "A new starter waits fifteen days for access. Most of that is one form, which three people read in turn.";
        let said = spoken(&[line(2.0, 9.0, text)]);
        let texts: Vec<_> = said.iter().map(|it| &*it.text).collect();
        assert_eq!(
            texts,
            [
                "A new starter waits fifteen days for access.",
                "Most of that is one form, which three people read in turn."
            ]
        );
        assert_eq!((said[0].at, said[1].until), (2.0, 9.0));
        assert_eq!(said[0].until, said[1].at);
        assert!((said[0].until - 5.0).abs() < 0.1);
    }

    #[test]
    fn leaves_none_too_long_or_too_short() {
        let long = "one two three four five six seven eight nine ten ".repeat(8);
        let said =
            spoken(&[line(0.0, 30.0, &long), line(30.2, 30.4, "Yes."), line(31.0, 33.0, "So.")]);
        assert!(said.iter().all(|it| letters(&it.text) <= MOST && !it.text.is_empty()));
        assert!(said.windows(2).all(|two| two[0].until <= two[1].at + 1e-9));
        let yes = said.iter().find(|it| it.text == "Yes.").unwrap();
        assert_eq!(yes.until, 31.0);
        assert_eq!(spoken(&[line(0.0, 5.0, &"字".repeat(200))]).len(), 3);
        assert_eq!(spoken(&[line(0.0, 5.0, &"x".repeat(100))]).len(), 2);
        assert!(spoken(&[]).is_empty());
    }
}
