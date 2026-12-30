//! Changing a text of the live clip: three-way merges, and edits to a `Y.Text` that touch only what
//! differs, so edits two people make at once both stay.

use std::ops::Range;
use std::time::{Duration, Instant};

use canvas_engine::yrs::{GetString, Text, TextRef, TransactionMut};
use sha2::{Digest, Sha256};
use similar::{Algorithm, DiffOp, capture_diff_slices_deadline};

/// The longest to look for the smallest difference. After that, what is left is one change, so a data
/// file in which every row differs does not hold up the clip.
const PATIENCE: Duration = Duration::from_millis(100);

/// A short name for one state of a source.
pub fn version(source: &str) -> String {
    Sha256::digest(source.as_bytes())[..6].iter().map(|b| format!("{b:02x}")).collect()
}

/// `ours` with what `theirs` changed since `base`. Where both changed the same lines, `theirs` wins,
/// and the rest of `ours` stays.
pub fn merge(base: &str, ours: &str, theirs: &str) -> String {
    merged(base, ours, theirs).0
}

/// The same, or nothing when both changed the same lines in different ways.
pub fn merge_both(base: &str, ours: &str, theirs: &str) -> Option<String> {
    let (merged, whole) = merged(base, ours, theirs);
    whole.then_some(merged)
}

/// The merged text, and whether all of `ours` is in it.
fn merged(base: &str, ours: &str, theirs: &str) -> (String, bool) {
    if ours == base || ours == theirs {
        return (theirs.to_string(), true);
    }
    if theirs == base {
        return (ours.to_string(), true);
    }
    let theirs = hunks(base, theirs);
    let mut all = hunks(base, ours);
    // What both changed alike is one change.
    all.retain(|ours| !theirs.contains(ours));
    let count = all.len();
    all.retain(|(at, _)| !theirs.iter().any(|(there, _)| clash(base, at, there)));
    let whole = all.len() == count;
    all.extend(theirs);
    // Lines put in before another line come before a change of that line.
    all.sort_by_key(|(at, _)| (at.start, at.end));
    let (mut out, mut done) = (String::new(), 0);
    for (at, text) in all {
        out.push_str(&base[done..at.start]);
        out.push_str(text);
        done = at.end;
    }
    (out + &base[done..], whole)
}

/// Whether two changes of `base` cannot both be made: they change the same lines, put lines in at the
/// same place, or meet at the end, where a last line without an end would run into the next.
fn clash(base: &str, a: &Range<usize>, b: &Range<usize>) -> bool {
    let overlap = a.start < b.end && b.start < a.end;
    let same_place = a.is_empty() && b.is_empty() && a.start == b.start;
    let touch = a.end == b.start || b.end == a.start;
    let at_the_end = a.end.max(b.end) == base.len();
    overlap || same_place || (touch && at_the_end)
}

/// Make `text` read `to`, by removing and inserting only what differs.
pub fn set(text: &TextRef, txn: &mut TransactionMut, to: &str) {
    let from = text.get_string(txn);
    // From the last change to the first, so the places before it stay right.
    for (at, remove, insert) in splices(&from, to).into_iter().rev() {
        if remove > 0 {
            text.remove_range(txn, at as u32, remove as u32);
        }
        if !insert.is_empty() {
            text.insert(txn, at as u32, insert);
        }
    }
}

/// The runs of lines that differ, as their bytes in `from` and what `to` has there.
fn hunks<'a>(from: &str, to: &'a str) -> Vec<(Range<usize>, &'a str)> {
    let (a, b): (Vec<&str>, Vec<&str>) =
        (from.split_inclusive('\n').collect(), to.split_inclusive('\n').collect());
    let starts = |lines: &[&str]| {
        let mut at = vec![0];
        for line in lines {
            at.push(at[at.len() - 1] + line.len());
        }
        at
    };
    let (from_at, to_at) = (starts(&a), starts(&b));
    capture_diff_slices_deadline(Algorithm::Myers, &a, &b, Some(Instant::now() + PATIENCE))
        .into_iter()
        .filter(|op| !matches!(op, DiffOp::Equal { .. }))
        .map(|op| {
            let (old, new) = (op.old_range(), op.new_range());
            (from_at[old.start]..from_at[old.end], &to[to_at[new.start]..to_at[new.end]])
        })
        .collect()
}

/// The changes that turn `from` into `to`, as byte place, bytes to remove and text to insert.
fn splices<'a>(from: &str, to: &'a str) -> Vec<(usize, usize, &'a str)> {
    let hunks = hunks(from, to).into_iter();
    hunks.map(|(at, new)| trim(at.start, &from[at], new)).collect()
}

/// One change without the text both sides start and end with.
fn trim<'a>(at: usize, old: &str, new: &'a str) -> (usize, usize, &'a str) {
    let same = |a: &mut dyn Iterator<Item = char>, b: &mut dyn Iterator<Item = char>| {
        a.zip(b).take_while(|(x, y)| x == y).map(|(x, _)| x.len_utf8()).sum::<usize>()
    };
    let head = same(&mut old.chars(), &mut new.chars());
    let (old, new) = (&old[head..], &new[head..]);
    let tail = same(&mut old.chars().rev(), &mut new.chars().rev());
    (at + head, old.len() - tail, &new[..new.len() - tail])
}

#[cfg(test)]
mod tests {
    use super::*;
    use canvas_engine::yrs::{Doc, Transact};

    #[test]
    fn a_source_changes_only_where_it_differs() {
        let from = "one\ntwo é\nthree\n";
        assert_eq!(splices(from, "one\ntwo éé\nthree\nfour\n"), [(10, 0, "é"), (17, 0, "four\n")]);
        assert_eq!(splices(from, from), []);
        for to in ["", "one\nthree\n", "zero\none\ntwo ü\nthree", "é", from] {
            for start in [from, "", "é\né\n"] {
                let doc = Doc::new();
                let text = doc.get_or_insert_text("t");
                let mut txn = doc.transact_mut();
                text.insert(&mut txn, 0, start);
                set(&text, &mut txn, to);
                assert_eq!(text.get_string(&txn), to, "from {start:?}");
            }
        }
    }

    #[test]
    fn theirs_wins_only_the_lines_both_changed() {
        let base = "a\nb\nc\nd\ne\n";
        for (ours, theirs, merged) in [
            ("A\nb\nc\nd\ne\n", "a\nb\nc\nd\nE\n", "A\nb\nc\nd\nE\n"),
            ("A\nb\nc\nD\ne\n", "a\nb\nc\nX\ne\n", "A\nb\nc\nX\ne\n"),
            // Lines side by side.
            ("A\nb\nc\nd\ne\n", "a\nB\nc\nd\ne\n", "A\nB\nc\nd\ne\n"),
            // A line put in before one that changed.
            ("a\nnew\nb\nc\nd\ne\n", "a\nB\nc\nd\ne\n", "a\nnew\nB\nc\nd\ne\n"),
            ("a\nb\nc\nd\ne\nours\n", "a\nb\nc\nd\ne\ntheirs\n", "a\nb\nc\nd\ne\ntheirs\n"),
            // The last line loses its end, so nothing can follow it.
            ("a\nb\nc\nd\ne\nours\n", "a\nb\nc\nd\ne", "a\nb\nc\nd\ne"),
            ("", "a\nb\nc\nd\nE\n", "a\nb\nc\nd\nE\n"),
        ] {
            assert_eq!(merge(base, ours, theirs), merged, "{ours:?} with {theirs:?}");
        }
    }

    #[test]
    fn a_large_file_that_is_all_new_is_quick() {
        let rows = |n: usize| (0..60_000).map(|i| format!("{i},{}\n", i * n)).collect::<String>();
        let (from, to) = (rows(3), rows(7));
        let start = Instant::now();
        let doc = Doc::new();
        let text = doc.get_or_insert_text("t");
        let mut txn = doc.transact_mut();
        text.insert(&mut txn, 0, &from);
        set(&text, &mut txn, &to);
        assert!(text.get_string(&txn) == to);
        assert!(start.elapsed() < Duration::from_secs(5), "{:?}", start.elapsed());
    }
}
