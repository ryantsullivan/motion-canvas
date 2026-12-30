//! Whether a number that a clip shows or says is in its rows, or follows from them: a total, an average,
//! a share, a difference or a change in percent.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::rows::{Format, Rows};

/// With more rows than this, only neighbours and the first and last are compared, since among many
/// differences any number is found.
const PAIRS: usize = 16;

/// A number as it is written in words.
#[derive(Clone, Debug, PartialEq)]
pub struct Said {
    pub text: String,
    value: f64,
    /// Half of the last digit that is written.
    slack: f64,
    percent: bool,
}

/// The numbers in a text. Those that are no amount are left out: a year, a time, a date, or a part of
/// a name such as Q3.
pub fn said(text: &str) -> Vec<Said> {
    let mut out = Vec::new();
    let letters: Vec<char> = text.chars().collect();
    let mut at = 0;
    while at < letters.len() {
        if letters[at].is_alphabetic() {
            let end = letters[at..].iter().position(|c| !c.is_alphanumeric() && *c != '-');
            let end = end.map_or(letters.len(), |n| at + n);
            let word: String = letters[at..end].iter().collect();
            if let Some(value) = spelled(&word) {
                out.push(Said { text: word, value, slack: 0.0, percent: false });
            }
            at = end;
            // The rest of a version or a file, as in v1.2.
            let digit = |at: usize| letters.get(at).is_some_and(char::is_ascii_digit);
            while letters.get(at) == Some(&'.') && digit(at + 1) {
                at += 1 + letters[at + 1..].iter().take_while(|c| c.is_ascii_digit()).count();
            }
            continue;
        }
        if !letters[at].is_ascii_digit() {
            at += 1;
            continue;
        }
        let from = at;
        let digit = |at: usize| letters.get(at).is_some_and(char::is_ascii_digit);
        while digit(at) || (matches!(letters.get(at), Some(',' | '.')) && digit(at + 1)) {
            at += 1;
        }
        let digits: String = letters[from..at].iter().filter(|c| **c != ',').collect();
        let before = from.checked_sub(1).map(|n| letters[n]);
        // A time, a date, a version or a file.
        let joined = |c: Option<&char>, far: bool| {
            matches!(c, Some(':' | '/' | '_')) && far || matches!(c, Some('-')) && far
        };
        let part = joined(before.as_ref(), from >= 2 && letters[from - 2].is_ascii_digit())
            || joined(letters.get(at), digit(at + 1))
            || digits.matches('.').count() > 1;
        if part {
            continue;
        }
        // The number of a step, as in "2. Get a code".
        let after = &letters[at..];
        let first = letters[..from].iter().rev().find(|c| **c != ' ').is_none_or(|c| *c == '\n');
        if first
            && at - from <= 2
            && matches!(after.first(), Some('.' | ')'))
            && after.get(1) == Some(&' ')
            && after[1..].iter().find(|c| **c != ' ').is_some_and(|c| c.is_alphabetic())
        {
            continue;
        }
        let rest: String = letters[at..].iter().take(12).collect();
        let next = rest.trim_start();
        let word = next.split(|c: char| !c.is_alphabetic()).next().unwrap_or_default();
        let glued = !rest.starts_with(' ');
        let (times, taken) = match word {
            "K" | "k" if glued => (1e3, 1),
            "M" | "m" if glued => (1e6, 1),
            "B" | "bn" if glued => (1e9, word.len()),
            "T" if glued => (1e12, 1),
            "thousand" => (1e3, 0),
            "million" => (1e6, 0),
            "billion" => (1e9, 0),
            _ => (1.0, 0),
        };
        // 3D, 1st and 20px are no amounts.
        if glued && taken == 0 && !word.is_empty() {
            at += word.chars().count();
            continue;
        }
        let Ok(value) = digits.parse::<f64>() else { continue };
        let decimals = digits.split_once('.').map_or(0, |(_, part)| part.len());
        let percent = next.starts_with('%') || word == "percent";
        let currency = before.is_some_and(|c| "$€£¥₹₩₽₺₪".contains(c));
        let year = decimals == 0
            && digits.len() == 4
            && (1900.0..2100.0).contains(&value)
            && !letters[from..at].contains(&',');
        if year && !percent && !currency && times == 1.0 {
            continue;
        }
        // Its unit is part of how it is written, so that the text alone says the same number.
        let space = rest.chars().count() - next.chars().count();
        let end = match word {
            _ if next.starts_with('%') => at + space + 1,
            "thousand" | "million" | "billion" | "percent" => at + space + word.len(),
            _ => at + taken,
        };
        at = end;
        let start = if currency { from - 1 } else { from };
        out.push(Said {
            text: letters[start..end.min(letters.len())].iter().collect(),
            value: value * times,
            slack: 0.5 * times * 10f64.powi(-(decimals as i32)),
            percent,
        });
    }
    out
}

/// A number from ten to ninety-nine in words. Smaller ones are often no amount, as in "the one thing".
fn spelled(word: &str) -> Option<f64> {
    const TEENS: [&str; 10] = [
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
    const TENS: [&str; 8] =
        ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
    const ONES: [&str; 9] =
        ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
    let word = word.to_lowercase();
    let place = |all: &[&str], word: &str| all.iter().position(|other| *other == word);
    if let Some(n) = place(&TEENS, &word) {
        return Some(10.0 + n as f64);
    }
    let (tens, ones) = word.split_once('-').unwrap_or((&word, ""));
    let tens = place(&TENS, tens)? as f64 * 10.0 + 20.0;
    match ones {
        "" => Some(tens),
        ones => Some(tens + place(&ONES, ones)? as f64 + 1.0),
    }
}

/// Every number that the rows back.
#[derive(Default)]
pub struct Backed {
    amounts: Vec<f64>,
    percents: Vec<f64>,
}

impl Backed {
    pub fn of<'a>(all: impl IntoIterator<Item = &'a Rows>) -> Self {
        let mut out = Self::default();
        for rows in all {
            out.add(rows);
        }
        out
    }

    fn add(&mut self, rows: &Rows) {
        let count = rows.cells.len();
        self.amounts.push(count as f64);
        // By the row, so that two columns of one row can be compared too.
        let mut lines: BTreeMap<usize, Vec<(f64, bool)>> = BTreeMap::new();
        for (c, column) in rows.columns.iter().enumerate() {
            let mut whole = Vec::new();
            let mut share = false;
            for (r, row) in rows.cells.iter().enumerate() {
                let own = rows.formats.as_ref().and_then(|all| all[r][c].as_ref());
                let (Some(value), percent) = shown(&row[c], own.unwrap_or(&column.format)) else {
                    // A number inside a text, as in "over 60".
                    if let Value::String(text) = &row[c] {
                        self.amounts.extend(said(text).iter().map(|said| said.value));
                    }
                    continue;
                };
                share |= percent;
                whole.push(value);
                lines.entry(r).or_default().push((value, percent));
                if percent {
                    self.percents.push(value);
                } else {
                    self.amounts.push(value);
                }
                // A share that is written as 0.25 is 25%.
                if value.abs() <= 1.0 && value.fract() != 0.0 {
                    self.percents.push(value * 100.0);
                }
            }
            self.column(&whole, share);
        }
        for line in lines.values() {
            let same: Vec<f64> =
                line.iter().filter(|(_, p)| *p == line[0].1).map(|(v, _)| *v).collect();
            let sum: f64 = same.iter().sum();
            self.amounts.push(sum);
            if sum != 0.0 && !line[0].1 {
                self.percents.extend(same.iter().map(|value| value / sum * 100.0));
            }
            self.pairs(&same, line[0].1);
        }
    }

    fn column(&mut self, all: &[f64], share: bool) {
        if all.is_empty() {
            return;
        }
        let sum: f64 = all.iter().sum();
        let derived = [sum, sum / all.len() as f64];
        if share {
            self.percents.extend(derived);
        } else {
            self.amounts.extend(derived);
            if sum != 0.0 {
                let mut so_far = 0.0;
                for value in all {
                    so_far += value;
                    self.percents.extend([value / sum * 100.0, so_far / sum * 100.0]);
                }
            }
        }
        self.pairs(all, share);
    }

    /// Differences, and changes in percent. The difference of two shares is one too, in points.
    fn pairs(&mut self, all: &[f64], share: bool) {
        let last = all.len().saturating_sub(1);
        for (i, a) in all.iter().enumerate() {
            for (j, b) in all.iter().enumerate().skip(i + 1) {
                if all.len() > PAIRS && j != i + 1 && !(i == 0 && j == last) {
                    continue;
                }
                self.amounts.push(b - a);
                if share {
                    self.percents.push(b - a);
                    continue;
                }
                for (from, to) in [(a, b), (b, a)] {
                    if *from != 0.0 {
                        self.percents.push((to - from) / from * 100.0);
                        self.percents.push(to / from * 100.0);
                    }
                }
            }
        }
    }

    /// Take in a number, as it is written, that is right without a row.
    pub fn stands(&mut self, number: &str) {
        for number in said(number) {
            match number.percent {
                true => self.percents.push(number.value),
                false => self.amounts.push(number.value),
            }
        }
    }

    pub fn has(&self, said: &Said) -> bool {
        let near = |value: &f64| {
            (value.abs() - said.value).abs() <= said.slack + 1e-9 * said.value.abs().max(1.0)
        };
        match said.percent {
            true => self.percents.iter().any(near),
            false => self.amounts.iter().chain(&self.percents_as_amounts()).any(near),
        }
    }

    /// Someone who writes "46 of 100" or a big 46 with a small % means the share.
    fn percents_as_amounts(&self) -> Vec<f64> {
        self.percents.iter().copied().filter(|value| value.fract() == 0.0).collect()
    }
}

/// A cell's number as a chart writes it, and whether that is a percentage.
fn shown(cell: &Value, format: &Format) -> (Option<f64>, bool) {
    let value = cell.as_f64().map(|value| value * format.times.filter(|t| *t > 1.0).unwrap_or(1.0));
    (value, format.suffix.trim() == "%")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(text: &str) -> Vec<String> {
        said(text).into_iter().map(|said| said.text).collect()
    }

    #[test]
    fn finds_the_numbers_that_are_amounts() {
        assert_eq!(all("Up 12.5% to $1,200, or 3.4M in 2027"), ["12.5%", "$1,200", "3.4M"]);
        assert_eq!(all("Fifteen days, twenty-one people, one thing"), ["Fifteen", "twenty-one"]);
        assert_eq!(all("Q3, H1, 10:30, 2027-01-02, 1/2, v1.2.3, 3D, 1st"), Vec::<String>::new());
        assert_eq!(said("4.2 million")[0].value, 4_200_000.0);
        assert_eq!(all("15."), ["15"]);
        assert_eq!(all("2. Get a code"), Vec::<String>::new());
        assert_eq!(all("1) Pay 30 euros\n12. Wait"), ["30"]);
        assert_eq!(all("We took 12. Then more"), ["12"]);
        let units = ["5 million", "17 percent", "17 %", "$3 billion", "3.4M"];
        assert_eq!(all(&units.join(" and ")), units);
    }

    #[test]
    fn knows_what_follows_from_rows() {
        let rows =
            crate::rows::read("a.csv", "month,days,share\nJan,14,40%\nApr,16,60%\nJul,15,55%\n")
                .unwrap();
        let backed = Backed::of([&rows]);
        let has = |text: &str| backed.has(&said(text)[0]);
        for yes in [
            "14 days",
            "45 in all",
            "15 on average",
            "down 2",
            "14% up",
            "14.3%",
            "60%",
            "20%",
            "fifteen",
        ] {
            assert!(has(yes), "{yes}");
        }
        for no in ["17 days", "17%", "99", "$1,200", "14.4%"] {
            assert!(!has(no), "{no}");
        }
        // The person can say that one is right without a row.
        let mut backed = backed;
        for number in ["seventeen", "17%", "88 million"] {
            backed.stands(number);
        }
        let has = |text: &str| backed.has(&said(text)[0]);
        assert!(has("17 days") && has("17%") && !has("99%"));
        assert!(has("88 million") && !has("88 weeks"));
    }

    #[test]
    fn rounds_as_far_as_it_is_written() {
        let rows = crate::rows::read("a.csv", "a,b\nx,\"1,243,500\"\n").unwrap();
        let backed = Backed::of([&rows]);
        let has = |text: &str| backed.has(&said(text)[0]);
        assert!(has("1.2M") && has("1.24 million") && has("1,243,500"));
        assert!(!has("1.3M") && !has("1.25M"));
    }
}
