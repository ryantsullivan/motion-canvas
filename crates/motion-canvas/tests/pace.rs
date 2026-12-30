//! Words that are on the frame too briefly to be read.

use motion_canvas::pace::brief;
use serde_json::json;

mod support;
use support::{Project, change};

#[tokio::test(flavor = "multi_thread")]
async fn words_that_go_before_they_are_read_are_found() {
    let project = Project::new();
    let live = project.live().await;
    let doc = live.doc();
    assert_eq!(brief(&project.contents(doc)), [], "two words for two seconds and more");

    let code = "export default function Title() {\n  return (\n    <g data-dc-id=\"all\">\n      <text data-dc-id=\"title\">Every new starter waits fifteen days for access</text>\n      <text data-dc-id=\"dash\">–</text>\n    </g>\n  );\n}\n";
    change(&project, doc, "peer:1", |c| {
        c.files.insert("scenes/title.tsx".into(), code.into());
    });
    // Eight words arrive at 0.5 s of three.
    assert_eq!(brief(&project.contents(doc)).len(), 1);
    let found = &brief(&project.contents(doc))[0];
    assert_eq!((&*found.scene, &*found.element, found.at), ("title", "title", 0.5));
    assert!(found.message.contains("for 2.5 s and takes about 2.8 s"), "{}", found.message);

    // The scene is long enough, but what is around the words leaves early.
    change(&project, doc, "peer:1", |c| c.clip.scenes[0].seconds = 6.0);
    assert_eq!(brief(&project.contents(doc)), []);
    let leaves = json!({ "exit": { "at": 2, "dur": 0.5 } });
    change(&project, doc, "peer:1", |c| {
        c.timelines.get_mut("title").unwrap()["tracks"]["all"] = leaves;
    });
    assert_eq!(brief(&project.contents(doc)).len(), 1);
    // A scene that is left out is not looked at.
    change(&project, doc, "peer:1", |c| c.clip.scenes[0].hidden = true);
    assert_eq!(brief(&project.contents(doc)), []);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_paragraph_is_read_as_one() {
    let project = Project::new();
    let live = project.live().await;
    let code = "export default () => (\n  <text data-dc-id=\"long\">\n    <tspan>Every new starter waits fifteen days</tspan>\n    <tspan>for access to the systems they need</tspan>\n    <tspan data-dc-id=\"late\">and nobody can say why that is so</tspan>\n  </text>\n);\n";
    change(&project, live.doc(), "peer:1", |c| {
        c.files.insert("scenes/title.tsx".into(), code.into());
        c.timelines.get_mut("title").unwrap()["tracks"] =
            json!({ "late": { "enter": { "at": 1.5, "dur": 0 } } });
    });
    let found = brief(&project.contents(live.doc()));
    let found: Vec<_> =
        found.iter().map(|it| (&*it.element, it.message.contains("Every"))).collect();
    assert_eq!(found, [("long", true), ("late", false)], "the line that comes later is its own");
}
