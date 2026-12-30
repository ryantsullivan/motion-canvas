//! `script.md`: what is said in each scene, under a heading that is the scene's id. The page reads and
//! writes it in the same way (`canvas/src/narration.ts`).

use crate::is_plain_id;

/// The script taken apart. Every byte of it is in one of the parts.
struct Parts<'a> {
    /// What comes before the first scene, such as a title.
    before: &'a str,
    /// Each scene's id with its part, the heading included.
    scenes: Vec<(&'a str, &'a str)>,
}

/// The scene that a line is the heading of.
pub fn heading(line: &str) -> Option<&str> {
    let id = line.strip_prefix("## ")?.trim();
    is_plain_id(id).then_some(id)
}

fn parts(script: &str) -> Parts<'_> {
    let (mut at, mut starts) = (0, Vec::new());
    for line in script.split_inclusive('\n') {
        if let Some(id) = heading(line) {
            starts.push((id, at));
        }
        at += line.len();
    }
    let ends = starts.iter().skip(1).map(|(_, at)| *at).chain([script.len()]);
    let scenes = starts.iter().zip(ends).map(|((id, from), to)| (*id, &script[*from..to]));
    let first = starts.first().map_or(script.len(), |(_, at)| *at);
    Parts { before: &script[..first], scenes: scenes.collect() }
}

/// The words of a part, without its heading.
fn words(part: &str) -> String {
    let words = part.split_once('\n').map_or("", |(_, words)| words);
    words.replace("\r\n", "\n").trim().to_string()
}

/// What is said in a scene. `None` when nothing is.
pub fn narration(script: &str, scene: &str) -> Option<String> {
    let parts = parts(script);
    let (_, part) = parts.scenes.into_iter().find(|(id, _)| *id == scene)?;
    Some(words(part)).filter(|words| !words.is_empty())
}

/// The scenes that have a part in the script.
pub fn narrated(script: &str) -> Vec<&str> {
    parts(script).scenes.into_iter().map(|(id, _)| id).collect()
}

/// The words that are with none of `scenes`: those before the first heading, without the title, and
/// those of a scene that is not there.
pub fn unplaced(script: &str, scenes: &[&str]) -> Option<String> {
    let parts = parts(script);
    let before = parts.before.lines().filter(|line| !line.starts_with("# "));
    let before = before.collect::<Vec<_>>().join("\n").trim().to_string();
    let gone = parts.scenes.iter().filter(|(id, _)| !scenes.contains(id));
    let all: Vec<_> = std::iter::once(before)
        .chain(gone.map(|(_, part)| words(part)))
        .filter(|words| !words.is_empty())
        .collect();
    (!all.is_empty()).then(|| all.join("\n\n"))
}

/// The script with other words for one scene, and everything else as it was. Without words, the scene's
/// part goes. A new part goes after that of the scene before it in `order`.
pub fn set_narration(script: &str, scene: &str, words: &str, order: &[&str]) -> String {
    let Parts { before, mut scenes } = parts(script);
    let end = if script.contains("\r\n") { "\r\n" } else { "\n" };
    // A line that reads as a heading would cut the words in two.
    let plain = words.replace("\r\n", "\n");
    let lines = plain.trim().lines().map(|line| match heading(line) {
        Some(id) => id,
        None => line,
    });
    let body = lines.collect::<Vec<_>>().join(end);
    let part = format!("## {scene}{end}{end}{body}");
    let at = scenes.iter().position(|(id, _)| *id == scene);
    match (at, body.is_empty()) {
        // A second part for the scene would be heard in its place, so it goes too.
        (Some(_), true) => scenes.retain(|(id, _)| *id != scene),
        (Some(at), false) => scenes[at].1 = &part,
        (None, true) => return script.to_string(),
        (None, false) => {
            let place = |id: &str| order.iter().position(|other| *other == id);
            let mine = place(scene);
            let earlier = |(id, _): &(&str, &str)| place(id).is_some_and(|at| Some(at) < mine);
            let after = scenes.iter().rposition(earlier).map_or(0, |at| at + 1);
            scenes.insert(after, (scene, &part));
        }
    }
    let all = std::iter::once(before).chain(scenes.into_iter().map(|(_, part)| part));
    let all: Vec<_> = all.map(str::trim_end).filter(|part| !part.is_empty()).collect();
    match all.is_empty() {
        true => String::new(),
        false => all.join(&end.repeat(2)) + end,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORDER: [&str; 3] = ["the-wait", "by-month", "the-ask"];
    const SCRIPT: &str =
        "# Access\n\n## the-wait\n\nFifteen days.\n\nFor access.\n\n## the-ask\n\nAsk early.\n";

    #[test]
    fn reads_what_is_said_in_a_scene() {
        assert_eq!(narration(SCRIPT, "the-wait").unwrap(), "Fifteen days.\n\nFor access.");
        assert_eq!(narration(SCRIPT, "by-month"), None);
        assert_eq!(narration("## a\n\n## b\nB", "a"), None);
        assert_eq!(narration("## a\r\n\r\nOne.\r\nTwo.\r\n", "a").unwrap(), "One.\nTwo.");
        // Another heading is words like any other.
        assert_eq!(narration("## a\n### b\n## Not An Id\n", "a").unwrap(), "### b\n## Not An Id");
    }

    #[test]
    fn changes_one_scene_and_nothing_else() {
        let now = set_narration(SCRIPT, "the-ask", " Ask today.\n", &ORDER);
        assert_eq!(now, SCRIPT.replace("Ask early.", "Ask today."));
        let now = set_narration(SCRIPT, "by-month", "No better.", &ORDER);
        assert_eq!(now, SCRIPT.replace("## the-ask", "## by-month\n\nNo better.\n\n## the-ask"));
        assert_eq!(set_narration(&now, "by-month", "", &ORDER), SCRIPT);
        assert_eq!(set_narration(SCRIPT, "by-month", " ", &ORDER), SCRIPT);
        assert_eq!(set_narration("", "a", "One.", &["a"]), "## a\n\nOne.\n");
        assert_eq!(set_narration("## a\n\nOne.\n", "a", "", &["a"]), "");
        assert_eq!(set_narration("## b\n\nB\n", "a", "A", &["a", "b"]), "## a\n\nA\n\n## b\n\nB\n");
        assert_eq!(
            set_narration("## a\r\n\r\nA\r\n", "b", "B\nC", &["a", "b"]),
            "## a\r\n\r\nA\r\n\r\n## b\r\n\r\nB\r\nC\r\n"
        );
        let twice = "## a\n\nNew\n\n## b\n\nB\n\n## a\n\nOld\n";
        assert_eq!(set_narration(twice, "a", "", &["a", "b"]), "## b\n\nB\n");
        let odd = set_narration("", "a", "One.\n## b\nTwo.", &["a", "b"]);
        assert_eq!(narration(&odd, "a").unwrap(), "One.\nb\nTwo.");
    }

    #[test]
    fn says_which_words_have_no_scene() {
        assert_eq!(unplaced(SCRIPT, &ORDER), None);
        assert_eq!(unplaced(SCRIPT, &["the-wait"]).unwrap(), "Ask early.");
        assert_eq!(unplaced("# T\n\nOne.\n\n## a\n\nA\n", &["a"]).unwrap(), "One.");
    }
}
