//! How English words are spoken in America, in the letters that Kokoro was taught. The dictionary is the
//! one of misaki (Apache-2.0), and so are the rules for the endings of words.

use std::collections::HashMap;
use std::io::Read;

use flate2::read::ZlibDecoder;

/// A word and its sounds on each line, packed.
const WORDS: &[u8] = include_bytes!("../../data/english.z");
/// The sounds of vowels, before which a few small words change.
const VOWELS: &str = "AIOQWYaiuæɑɐɒɔəɛɜɪʊʌᵻ";
/// The sounds that make a `t` after them soft, as in "waiting".
const SOFTEN: &str = "AIOWYiuæɑəɛɪɹʊʌ";
/// Marks that are heard as a pause or in the tone.
const MARKS: &str = ".,!?;:—…";
/// Letters that are said one by one, though the dictionary has a word that is written like them.
const INITIALS: [&str; 4] = ["US", "IT", "WHO", "ID"];

pub struct English {
    words: HashMap<String, String>,
}

impl Default for English {
    fn default() -> Self {
        let mut all = String::new();
        ZlibDecoder::new(WORDS).read_to_string(&mut all).expect("it was packed whole");
        let words = all.lines().filter_map(|line| line.split_once('\t'));
        Self { words: words.map(|(word, said)| (word.into(), said.into())).collect() }
    }
}

impl English {
    /// The sounds of a text in parts of at most `most`, cut between sentences where it can be, and the
    /// words that no dictionary has.
    pub fn parts(&self, text: &str, most: usize) -> (Vec<String>, Vec<String>) {
        let mut unsure = Vec::new();
        let mut out: Vec<String> = Vec::new();
        for paragraph in text.lines().filter(|line| !line.trim().is_empty()) {
            let mut part = String::new();
            for sentence in sentences(paragraph) {
                let said = self.sentence(sentence, &mut unsure);
                if !part.is_empty() && long(&part) + 1 + long(&said) > most {
                    out.push(std::mem::take(&mut part));
                }
                for word in said.split(' ').filter(|word| !word.is_empty()) {
                    // Only a sentence that is too long by itself is cut inside.
                    if !part.is_empty() && long(&part) + 1 + long(word) > most {
                        out.push(std::mem::take(&mut part));
                    }
                    if !part.is_empty() {
                        part.push(' ');
                    }
                    part.extend(word.chars().take(most));
                }
            }
            out.extend((!part.is_empty()).then_some(part));
        }
        (out, unsure)
    }

    fn sentence(&self, text: &str, unsure: &mut Vec<String>) -> String {
        let spoken = written_out(text);
        // Each word with the marks after it.
        let words: Vec<(&str, String)> = spoken
            .split_whitespace()
            .map(|token| {
                let word = token.trim_matches(|c: char| !c.is_alphanumeric());
                let end = token.trim_end_matches(|c: char| !c.is_alphanumeric()).len();
                // "Mr." and "etc." have their dot in the dictionary.
                match token.strip_suffix('.').is_some() && self.words.contains_key(token) {
                    true => (token, String::new()),
                    false => (word, token[end..].chars().filter(|c| MARKS.contains(*c)).collect()),
                }
            })
            .collect();
        let mut out: Vec<String> = Vec::new();
        // From the end, since the next sound changes some words.
        let mut next = None;
        // Whether a word beside this one is in capitals, and not for being initials.
        let loud = |at: usize| {
            let beside = [at.checked_sub(1), Some(at + 1)].into_iter().flatten();
            beside.filter_map(|at| words.get(at)).any(|(word, _)| {
                let known = !INITIALS.contains(word) && self.look(word).is_some();
                known && long(word) > 1 && word.chars().all(char::is_uppercase)
            })
        };
        for (at, (word, marks)) in words.iter().enumerate().rev() {
            let mut said = match word.is_empty() {
                true => String::new(),
                // "JOIN US" is not about a country.
                false if INITIALS.contains(word) && loud(at) => {
                    unsure.push((*word).into());
                    self.known(word).unwrap_or_default()
                }
                false => self.word(word, next, unsure),
            };
            if let Some(first) = said.chars().find(|c| !"ˈˌ".contains(*c)) {
                next = Some(first);
            }
            // The dot of "J. Lee" is no pause.
            let initial = long(word) == 1
                && word.chars().all(|c| c.is_uppercase() && c != 'I')
                && at + 1 < words.len();
            let marks = if initial && marks == "." { "" } else { &**marks };
            if !marks.is_empty() {
                next = None;
            }
            said.push_str(marks);
            out.push(said);
        }
        out.reverse();
        unsure.dedup();
        out.retain(|said| !said.is_empty());
        out.join(" ")
    }

    /// `next` is the sound after it, when nothing pauses in between.
    fn word(&self, word: &str, next: Option<char>, unsure: &mut Vec<String>) -> String {
        let vowel = next.map(|c| VOWELS.contains(c));
        match (word.to_lowercase().as_str(), vowel) {
            ("a", _) if word == "a" || next.is_some() => return "ɐ".into(),
            ("an", _) => return "ɐn".into(),
            ("the", Some(false) | None) => return "ðə".into(),
            ("the", Some(true)) => return "ði".into(),
            ("to", Some(false)) => return "tə".into(),
            ("to", Some(true)) => return "tʊ".into(),
            ("i", _) => return "ˌI".into(),
            _ => {}
        }
        if INITIALS.contains(&word) {
            return self.letters(word);
        }
        if let Some(said) = self.known(word) {
            // "SOP" is found as "sop", which may not be what is meant.
            if is_initials(word) && !self.words.contains_key(word) {
                unsure.push(word.into());
            }
            return said;
        }
        // "onboarding" is known by its parts, and so is "day-one".
        let parts: Vec<&str> =
            word.split(|c: char| "-/_.&+".contains(c)).filter(|part| !part.is_empty()).collect();
        if parts.len() > 1 {
            return parts
                .iter()
                .map(|part| self.word(part, None, unsure))
                .collect::<Vec<_>>()
                .join(" ");
        }
        if let Some(said) = self.joined(word) {
            return said;
        }
        if !unsure.iter().any(|other| other == word) && !is_initials(word) {
            unsure.push(word.into());
        }
        self.letters(word)
    }

    fn look(&self, word: &str) -> Option<&String> {
        self.words.get(word).or_else(|| self.words.get(&word.to_lowercase())).or_else(|| {
            let mut letters = word.chars();
            let first = letters.next()?.to_uppercase().to_string();
            self.words.get(&(first + letters.as_str()))
        })
    }

    /// A word of the dictionary, with an ending or without.
    fn known(&self, word: &str) -> Option<String> {
        let word = word.replace('’', "'");
        if let Some(said) = self.look(&word) {
            return Some(said.clone());
        }
        let stem = |ending: &str, instead: &str| {
            let stem = word.strip_suffix(ending).filter(|stem| stem.chars().count() > 1)?;
            // The plural of a word in capitals is said letter by letter first: "PDFs".
            let own = is_initials(stem).then(|| self.letters(stem));
            own.or_else(|| self.look(&format!("{stem}{instead}")).cloned())
        };
        let s = ["s", "es", "'s", "s'"].iter().find_map(|ending| stem(ending, ""));
        if let Some(said) = s.or_else(|| stem("ies", "y")) {
            return Some(with_s(&said));
        }
        if let Some(said) = stem("ed", "").or_else(|| stem("ed", "e")).or_else(|| stem("ied", "y"))
        {
            return Some(with_ed(&said));
        }
        let doubled = |ending: &str| {
            let stem = word.strip_suffix(ending)?;
            let mut last = stem.chars().rev();
            (last.next()? == last.next()?).then(|| self.look(&stem[..stem.len() - 1]).cloned())?
        };
        if let Some(said) = doubled("ed") {
            return Some(with_ed(&said));
        }
        let ing = stem("ing", "").or_else(|| stem("ing", "e")).or_else(|| doubled("ing"));
        ing.map(|said| with_ing(&said))
    }

    /// Two words written as one, such as "timesheet".
    fn joined(&self, word: &str) -> Option<String> {
        let start = |at: &usize| {
            *at >= 3 || ["on", "in", "up", "re", "un", "co"].contains(&&*word[..*at].to_lowercase())
        };
        let cuts = word.char_indices().map(|(at, _)| at).skip(1);
        let cuts = cuts.filter(|at| word.len() - at >= 3 && start(at));
        let mut found = cuts.filter_map(|at| {
            let (first, second) = (self.look(&word[..at])?, self.known(&word[at..])?);
            Some((word.len().abs_diff(2 * at), first, second))
        });
        let mut best = found.next()?;
        for other in found {
            if other.0 < best.0 {
                best = other;
            }
        }
        Some(format!("{}{}", best.1, best.2.replace('ˈ', "ˌ")))
    }

    /// Letter by letter, the last one the strongest.
    fn letters(&self, word: &str) -> String {
        // The dictionary has some letters only in capitals, and the others only without.
        let name = |c: char| self.look(&c.to_uppercase().to_string());
        let names: Vec<&String> = word.chars().filter_map(name).collect();
        let (last, first) = match names.split_last() {
            Some(it) => it,
            None => return String::new(),
        };
        let first: String = first.iter().map(|it| it.replace('ˈ', "ˌ")).collect();
        format!("{first}{last}")
    }
}

fn long(text: &str) -> usize {
    text.chars().count()
}

/// `HR` or `U.S.`: letters that are said one by one.
fn is_initials(word: &str) -> bool {
    let letters = word.chars().filter(|c| c.is_alphabetic()).count();
    (2..=5).contains(&letters) && word.chars().all(|c| c.is_uppercase() || c == '.')
}

fn with_s(said: &str) -> String {
    match said.chars().last() {
        Some(last) if "ptkfθ".contains(last) => format!("{said}s"),
        Some(last) if "szʃʒʧʤ".contains(last) => format!("{said}ᵻz"),
        _ => format!("{said}z"),
    }
}

/// Whether the word ends in a `t` that turns soft before an ending, and the word without it.
fn soft(said: &str) -> Option<&str> {
    let rest = said.strip_suffix('t')?;
    rest.chars().last().is_some_and(|c| SOFTEN.contains(c)).then_some(rest)
}

fn with_ed(said: &str) -> String {
    match said.chars().last() {
        Some(last) if "pkfθʃsʧ".contains(last) => format!("{said}t"),
        Some('d') => format!("{said}ᵻd"),
        Some('t') => match soft(said) {
            Some(rest) => format!("{rest}ɾᵻd"),
            None => format!("{said}ᵻd"),
        },
        _ => format!("{said}d"),
    }
}

fn with_ing(said: &str) -> String {
    match soft(said) {
        Some(rest) => format!("{rest}ɾɪŋ"),
        None => format!("{said}ɪŋ"),
    }
}

/// Cut after a mark that ends a sentence and has a space behind it.
fn sentences(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut from = 0;
    let mut letters = text.char_indices().peekable();
    while let Some((at, c)) = letters.next() {
        let space = letters.peek().is_none_or(|(_, next)| next.is_whitespace());
        if ".!?…".contains(c) && space {
            let end = at + c.len_utf8();
            // "Dr. Lee" goes on.
            let word = text[from..at].rsplit(' ').next().unwrap_or_default();
            if c != '.' || word.chars().count() > 2 || word.chars().any(|c| c.is_numeric()) {
                out.push(text[from..end].trim());
                from = end;
            }
        }
    }
    out.push(text[from..].trim());
    out.retain(|sentence| !sentence.is_empty());
    out
}

// Numbers

const ONES: [&str; 20] = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
];
const TENS: [&str; 10] =
    ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

fn number(n: u64) -> String {
    let with = |head: String, rest: u64| match rest {
        0 => head,
        rest => format!("{head} {}", number(rest)),
    };
    match n {
        0..20 => ONES[n as usize].into(),
        20..100 => with(TENS[n as usize / 10].into(), n % 10),
        100..1000 => with(format!("{} hundred", ONES[n as usize / 100]), n % 100),
        _ => {
            let (size, name) = match n.ilog10() / 3 {
                1 => (1000, "thousand"),
                2 => (1_000_000, "million"),
                3 => (1_000_000_000, "billion"),
                _ => (1_000_000_000_000, "trillion"),
            };
            with(format!("{} {name}", number(n / size)), n % size)
        }
    }
}

/// `third` for `three`: only the last word changes.
fn ordinal(n: u64) -> String {
    let whole = number(n);
    let (head, last) = whole.rsplit_once(' ').map_or(("", &*whole), |(head, last)| (head, last));
    let last = match last {
        "one" => "first".into(),
        "two" => "second".into(),
        "three" => "third".into(),
        "five" => "fifth".into(),
        "eight" => "eighth".into(),
        "nine" => "ninth".into(),
        "twelve" => "twelfth".into(),
        last => match last.strip_suffix('y') {
            Some(stem) => format!("{stem}ieth"),
            None => format!("{last}th"),
        },
    };
    format!("{head} {last}").trim().into()
}

/// The minutes in what follows an hour, such as `:30`.
fn minutes(rest: &str) -> Option<u64> {
    let two = rest.strip_prefix(':')?.get(..2)?;
    let more = rest[3..].starts_with(|c: char| c.is_ascii_digit() || c == ':');
    let digits = two.bytes().all(|b| b.is_ascii_digit()) && !more;
    two.parse().ok().filter(|n| digits && *n < 60)
}

/// A text with its numbers and signs in words.
fn written_out(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(|c: char| c.is_ascii_digit()) {
        let before = &rest[..at];
        let inside = before.chars().last().is_some_and(char::is_alphabetic);
        let money = [("$", "dollar"), ("€", "euro"), ("£", "pound")];
        let currency = money.iter().find(|(sign, _)| before.ends_with(sign));
        let before = currency.map_or(before, |(sign, _)| &before[..before.len() - sign.len()]);
        let less = before.ends_with(['-', '−'])
            && before.chars().rev().nth(1).is_none_or(char::is_whitespace);
        out.push_str(before.strip_suffix(['-', '−']).filter(|_| less).unwrap_or(before));
        if less {
            out.push_str("minus ");
        }
        if inside {
            out.push(' ');
        }
        rest = &rest[at..];
        let mut end = 0;
        for (n, c) in rest.char_indices() {
            let digit = |n: usize| rest[n..].starts_with(|c: char| c.is_ascii_digit());
            if !(c.is_ascii_digit() || ((c == ',' || c == '.') && digit(n + 1))) {
                break;
            }
            end = n + 1;
        }
        let written = &rest[..end];
        rest = &rest[end..];
        let plain = written.replace(',', "");
        let (whole, part) = plain.split_once('.').map_or((&*plain, None), |(a, b)| (a, Some(b)));
        let digits = |text: &str| {
            let all = text.bytes().map(|b| ONES[usize::from(b.wrapping_sub(b'0')).min(9)]);
            all.collect::<Vec<_>>().join(" ")
        };
        let value: Option<u64> = whole.parse().ok().filter(|n| *n < 1_000_000_000_000_000);
        let after = |ending: &str| {
            rest.strip_prefix(ending).filter(|r| !r.starts_with(char::is_alphanumeric))
        };
        let mut said = match value {
            // A time, such as 3:30.
            Some(n @ 0..24) if part.is_none() && minutes(rest).is_some() => {
                let to = minutes(rest).unwrap_or_default();
                rest = &rest[3..];
                match to {
                    0 if [" a", " p", " A", " P", "a", "p", "A", "P"].iter().any(|half| {
                        rest.strip_prefix(half).is_some_and(|r| r.starts_with(['m', 'M', '.']))
                    }) =>
                    {
                        number(n)
                    }
                    0 => format!("{} o'clock", number(n)),
                    1..10 => format!("{} oh {}", number(n), number(to)),
                    _ => format!("{} {}", number(n), number(to)),
                }
            }
            // Codes such as 007 are read out.
            Some(_) if whole.len() > 1 && whole.starts_with('0') => digits(whole),
            Some(n) if ["st", "nd", "rd", "th"].iter().any(|end| after(end).is_some()) => {
                rest = &rest[2..];
                ordinal(n)
            }
            // A year: "nineteen eighty four", but "two thousand five".
            Some(n)
                if (1100..2100).contains(&n)
                    && part.is_none()
                    && !written.contains(',')
                    && currency.is_none()
                    && !(2000..2010).contains(&n)
                    && !after("%").is_some() =>
            {
                match n % 100 {
                    0 => format!("{} hundred", number(n / 100)),
                    last @ 1..10 => format!("{} oh {}", number(n / 100), number(last)),
                    last => format!("{} {}", number(n / 100), number(last)),
                }
            }
            Some(n) => number(n),
            None => digits(whole),
        };
        const SIZES: [&str; 4] = [" thousand", " million", " billion", " trillion"];
        // "$1.25" has cents, and "$1.25 million" and "$1.25bn" have none.
        let large = ["K", "k", "M", "m", "B", "bn"].iter().any(|size| after(size).is_some())
            || SIZES.iter().any(|size| after(size).is_some());
        let mut cents = None;
        match part {
            Some(part) if currency.is_some() && part.len() == 2 && !large => {
                cents = part.parse::<u64>().ok().filter(|n| *n > 0);
            }
            Some(part) if part.contains('.') => {
                for part in part.split('.') {
                    said += &format!(" point {}", digits(part));
                }
            }
            Some(part) => said += &format!(" point {}", digits(part)),
            None => {}
        }
        for (sign, name) in [
            ("%", "percent"),
            ("K", "thousand"),
            ("k", "thousand"),
            ("M", "million"),
            ("B", "billion"),
            ("bn", "billion"),
            ("m", "million"),
            ("x", "times"),
        ] {
            // "5 m" is a length, and "$5m" is money.
            // The last letter of "B2B" is one, too.
            let size = !inside && (sign != "m" || currency.is_some());
            if let Some(left) = after(sign).filter(|_| size) {
                said += &format!(" {name}");
                rest = left;
                break;
            }
        }
        if let Some((_, name)) = currency {
            for size in SIZES {
                if let Some(left) = rest.strip_prefix(size) {
                    said += size;
                    rest = left;
                }
            }
            said += &format!(" {name}{}", if said == "one" { "" } else { "s" });
            if let Some(cents) = cents {
                said +=
                    &format!(" and {} cent{}", number(cents), if cents == 1 { "" } else { "s" });
            }
        }
        out.push_str(&said);
        // The seconds of a time come after its minutes.
        if !inside
            && rest
                .strip_prefix(':')
                .is_some_and(|r| r.bytes().take(2).filter(u8::is_ascii_digit).count() == 2)
        {
            out.push(' ');
            rest = &rest[1..];
            continue;
        }
        // "2-3 days" is from two to three, and "2:1" is two to one.
        let to = rest
            .strip_prefix(['-', '–', ':'])
            .filter(|r| r.starts_with(|c: char| c.is_ascii_digit()));
        if let Some(left) = to {
            out.push_str(" to ");
            rest = left;
        } else if rest.starts_with(char::is_alphabetic) {
            out.push(' ');
        }
    }
    out.push_str(rest);
    let signs = [
        (" & ", " and "),
        ("%", " percent"),
        (" + ", " plus "),
        (" = ", " equals "),
        ("@", " at "),
        (" - ", " — "),
        (" – ", " — "),
        ("—", "— "),
        ("...", "…"),
        (" / ", " or "),
    ];
    signs.iter().fold(out, |out, (sign, word)| out.replace(sign, word))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_numbers_and_signs_in_words() {
        for (text, said) in [
            ("15 days", "fifteen days"),
            (
                "In 1984, 2005 and 2026",
                "In nineteen eighty four, two thousand five and twenty twenty six",
            ),
            ("1,250,300 people", "one million two hundred fifty thousand three hundred people"),
            ("up 12.5%", "up twelve point five percent"),
            ("$1.2M or $3.50", "one point two million dollars or three dollars and fifty cents"),
            (
                "$1.25 million, €2.50bn and $4.75 more",
                "one point two five million dollars, two point five zero billion euros and four dollars and seventy five cents more",
            ),
            ("the 23rd and 30th", "the twenty third and thirtieth"),
            ("2-3 weeks at -5", "two to three weeks at minus five"),
            ("code 007 for Q3", "code zero zero seven for Q three"),
            ("Our B2B sales", "Our B two B sales"),
            ("at 3:30, 9:05 or 12:00", "at three thirty, nine oh five or twelve o'clock"),
            ("from 9:00 am to 5:00 p.m.", "from nine am to five p.m."),
            ("at 09:30 and 08:00", "at nine thirty and eight o'clock"),
            ("12:30:45", "twelve thirty forty five"),
            ("a 2:1 lead", "a two to one lead"),
            ("Tom & Jo", "Tom and Jo"),
            ("version 1.2.3.", "version one point two point three."),
        ] {
            assert_eq!(written_out(text), said);
        }
    }

    #[test]
    fn knows_how_words_are_said() {
        let english = English::default();
        let mut unsure = Vec::new();
        let said = english.sentence("The end of the wait: a new starter.", &mut unsure);
        assert_eq!(said, "ði ˈɛnd ʌv ðə wˈAt: ɐ nˈu stˈɑɹɾəɹ.");
        for word in
            ["timesheets", "PDFs", "re-onboarded", "waited", "planning", "don’t", "Mr.", "U.S."]
        {
            assert!(!english.sentence(word, &mut unsure).is_empty(), "{word}");
        }
        assert_eq!(unsure, Vec::<String>::new());
        assert_eq!(english.sentence("waiting", &mut unsure), "wˈAɾɪŋ");
        english.sentence("Ask Qzxwv, and Qzxwv again.", &mut unsure);
        assert_eq!(unsure, ["Qzxwv"]);
        for letter in 'A'..='Z' {
            assert!(!english.letters(&letter.to_string()).is_empty(), "{letter}");
        }
        assert_eq!(english.letters("API"), "ˌApˌiˈI");
        let name = english.sentence("Ask J. Lee.", &mut Vec::new());
        assert_eq!(name.matches('.').count(), 1, "{name}");
        let join = english.sentence("JOIN US", &mut Vec::new());
        assert!(join.ends_with(&english.known("us").unwrap()), "{join}");
        let us = english.sentence("The US team", &mut Vec::new());
        assert_eq!(us, format!("ðə {} {}", english.letters("US"), english.known("team").unwrap()));
    }

    #[test]
    fn cuts_between_sentences() {
        let english = English::default();
        let (parts, _) = english.parts("Dr. Lee waits. Then she asks!\n\nIt is done.", 380);
        assert_eq!(parts.len(), 2);
        let long = "We wait for access and then we wait again. ".repeat(20);
        let (parts, _) = english.parts(&long, 120);
        assert!(parts.iter().all(|part| part.chars().count() <= 120));
        assert!(parts.iter().all(|part| part.ends_with('.')));
        let (parts, _) = english.parts(&"wait ".repeat(200), 100);
        assert!(parts.iter().all(|part| part.chars().count() <= 100));
        assert!(english.parts("  \n", 100).0.is_empty());
    }
}
