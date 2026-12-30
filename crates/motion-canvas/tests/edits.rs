//! Claude's tools that change a clip, and what they leave alone.

mod support;

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::Path;

use canvas_motion::{Frames, Renderer};
use clip_model::Theme;
use motion_canvas::scene::ready;
use motion_canvas::style::Style;
use serde_json::{Value, json};
use support::{Project, until, write};

const SCENE: &str = r##"import { color, font } from '@kit';
import { useValue } from '@motion';

function Count() {
  return <>{Math.round(useValue('total', '--days', 0))}</>;
}

export default function Title() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="total" x={160} y={400} fontSize={200} fill={color.accent}>
        <Count />
      </text>
      <text x={160} y={600} fontSize={80}>Fifteen days</text>
      <text data-dc-id="late" x={160} y={800} fontSize={80}>of waiting</text>
    </g>
  );
}
"##;

fn timeline() -> Value {
    json!({ "tracks": {
        "total": { "enter": { "at": 0, "dur": 0.2 }, "--days": [[0.2, 0], [1, 15]] },
        "late": { "enter": { "at": 2, "dur": 0.5, "preset": "rise" } }
    } })
}

async fn drawn() -> Project {
    let project = Project::new();
    let args = json!({ "path": "c", "scene": "title", "source": SCENE, "timeline": timeline() });
    let (ok, said) = project.call("write_scene", args).await;
    assert!(ok && said.get("problems").is_none(), "{said}");
    project
}

#[tokio::test(flavor = "multi_thread")]
async fn changes_the_storyboard_in_one_step() {
    let project = Project::new();
    let live = project.live().await;
    let before = project.contents(live.doc());
    let (ok, out) = project
        .call(
            "edit_clip",
            json!({
                "path": "c", "title": "Access", "theme": "dark", "shape": "1:1",
                "add": [
                    { "name": "Opening", "seconds": 2, "after": "start" },
                    { "name": "The ask", "seconds": 3, "words": "Ask early." }
                ],
                "change": [{ "id": "chart", "seconds": 5, "hidden": true }],
                "remove": ["title"],
                "order": ["the-ask", "opening", "chart"]
            }),
        )
        .await;
    assert!(ok, "{out}");
    let ids: Vec<_> = out["scenes"].as_array().unwrap().iter().map(|s| &s["id"]).collect();
    assert_eq!(ids, ["the-ask", "opening", "chart"]);
    assert_eq!((&out["title"], &out["seconds"]), (&json!("Access"), &json!(5.0)));
    let now = project.contents(live.doc());
    assert_eq!((now.clip.theme.clone(), now.clip.size.width), (Theme::Dark, 1080));
    // What only another version knows stays, and so does nothing of the scene that went.
    assert_eq!(now.clip.extra, before.clip.extra);
    assert!(now.timelines.is_empty() && !now.files.contains_key("scenes/title.tsx"));
    let history = project.module.store().history(live.doc()).unwrap();
    assert_eq!(history.depth().undo, 1);
    history.undo();
    assert_eq!(project.contents(live.doc()), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn keeps_a_way_to_begin_that_only_another_version_knows() {
    let project = Project::new();
    let live = project.live().await;
    let zoom = json!({ "with": "zoom", "seconds": 1 });
    support::change(&project, live.doc(), "person", |to| {
        to.clip.scenes[1].extra.insert("begins".into(), zoom.clone());
    });
    let id = project.contents(live.doc()).clip.scenes[1].id.clone();
    let args =
        json!({ "path": "c", "mode": "direct", "change": [{ "id": id, "name": "New name" }] });
    let (ok, out) = project.call("edit_clip", args).await;
    assert!(ok, "{out}");
    let scene = project.contents(live.doc()).clip.scenes[1].clone();
    assert_eq!((&*scene.name, &scene.extra["begins"]), ("New name", &zoom));
}

#[tokio::test(flavor = "multi_thread")]
async fn refuses_an_edit_whole() {
    let project = drawn().await;
    let live = project.live().await;
    let before = project.contents(live.doc());
    for (tool, args, why) in [
        ("edit_clip", json!({ "title": "X", "order": ["title"] }), "each scene once"),
        ("edit_clip", json!({ "title": "X", "remove": ["nope"] }), "There is no scene `nope`"),
        ("edit_clip", json!({ "title": "X", "add": [{ "name": "A" }] }), "how many `seconds`"),
        ("edit_clip", json!({ "change": [{ "id": "title", "seconds": -1 }] }), "longer than 0"),
        ("edit_clip", json!({ "kit": "acme" }), "is not installed"),
        ("write_scene", json!({ "scene": "title", "source": "export default (" }), "Nothing was"),
        (
            "write_scene",
            json!({ "scene": "title", "source": "import x from 'three';\nexport default () => <g />;" }),
            "cannot import `three`",
        ),
        (
            "write_scene",
            json!({ "scene": "title", "source": "export const a = 1;" }),
            "no default export",
        ),
        (
            "write_scene",
            json!({ "scene": "title", "edits": [{ "old": "fontSize={80}", "new": "" }] }),
            "more than once",
        ),
        (
            "write_scene",
            json!({ "scene": "title", "version": "old", "source": SCENE }),
            "has changed since",
        ),
        (
            "write_scene",
            json!({ "scene": "title", "timeline": { "tracks": { "a": { "enter": 1 } } } }),
            "Nothing was written",
        ),
        ("set_text", json!({ "scene": "title", "element": "nope", "text": "x" }), "nope"),
        (
            "set_timing",
            json!({ "scene": "title", "tracks": { "nope": { "x": [[0, 1]] } } }),
            "no element `nope`",
        ),
    ] {
        let mut args = args;
        args["path"] = json!("c");
        let (ok, said) = project.call(tool, args.clone()).await;
        assert!(!ok && said.as_str().unwrap().contains(why), "{tool} {args}: {said}");
    }
    assert_eq!(project.contents(live.doc()), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn changes_words_and_timing_and_nothing_else() {
    let project = drawn().await;
    let live = project.live().await;
    let (ok, said) = project
        .call(
            "set_text",
            json!({ "path": "c", "scene": "title", "element": "late", "text": "of nothing" }),
        )
        .await;
    assert!(ok, "{said}");
    let source = project.contents(live.doc()).files["scenes/title.tsx"].clone();
    assert_eq!(source, SCENE.replace("of waiting", "of nothing"));

    // Only the start changes, and the rest of the entrance stays.
    let (ok, said) = project
        .call(
            "set_timing",
            json!({ "path": "c", "scene": "title", "seconds": 3.5,
                "tracks": { "late": { "enter": { "at": 1.5 } }, "total": { "--days": [[0.2, 0], [1, 12]] } } }),
        )
        .await;
    assert!(ok, "{said}");
    let contents = project.contents(live.doc());
    let tracks = &contents.timelines["title"]["tracks"];
    assert_eq!(tracks["late"], json!({ "enter": { "at": 1.5, "dur": 0.5, "preset": "rise" } }));
    assert_eq!(tracks["total"]["--days"], json!([[0.2, 0], [1, 12]]));
    assert_eq!(tracks["total"]["enter"]["dur"], json!(0.2));
    assert_eq!(contents.clip.scene("title").unwrap().seconds, 3.5);

    // An element without an id of its own gets one, so that its track stays with it.
    let (_, read) = project.call("read_scene", json!({ "path": "c", "scene": "title" })).await;
    let elements = read["elements"].as_array().unwrap();
    let words = elements.iter().find(|e| e["text"] == "Fifteen days").unwrap();
    assert_eq!(words["fixed"], false);
    let id = words["id"].as_str().unwrap();
    let (ok, said) = project
        .call(
            "set_timing",
            json!({ "path": "c", "scene": "title",
                "tracks": { id: { "enter": { "at": 0, "dur": 1 } }, "late": null },
                "camera": { "zoom": [[0, 1], [2, 1.2]] } }),
        )
        .await;
    assert!(ok && said.get("problems").is_none(), "{said}");
    let id = said["newIds"][id].as_str().unwrap_or(id);
    let contents = project.contents(live.doc());
    assert!(contents.files["scenes/title.tsx"].contains(&format!("data-dc-id=\"{id}\"")));
    let timeline = &contents.timelines["title"];
    assert!(timeline["tracks"].get(id).is_some() && timeline["tracks"].get("late").is_none());
    assert_eq!(timeline["camera"]["zoom"], json!([[0, 1], [2, 1.2]]));
    until(|| project.text("c/scenes/title.timeline.json").contains("zoom")).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn times_a_group_and_what_is_in_it_at_once() {
    let project = drawn().await;
    let edit = json!([{ "old": "<text x={160} y={600} fontSize={80}>Fifteen days</text>",
        "new": "<g><text x={160} y={600} fontSize={80}>Fifteen days</text></g>" }]);
    let (ok, out) =
        project.call("write_scene", json!({ "path": "c", "scene": "title", "edits": edit })).await;
    assert!(ok, "{out}");
    let (_, read) = project.call("read_scene", json!({ "path": "c", "scene": "title" })).await;
    let elements = read["elements"].as_array().unwrap();
    let loose: Vec<_> = elements
        .iter()
        .filter(|e| e["fixed"] == false)
        .map(|e| e["id"].as_str().unwrap().to_string())
        .collect();
    let of =
        |end: &str| loose.iter().filter(|id| id.contains(end)).max_by_key(|id| id.len()).unwrap();
    let words = of("text");
    let group = words.rsplit_once('/').unwrap().0;
    let tracks =
        json!({ group: { "enter": { "at": 0, "dur": 1 } }, words: { "x": [[0, 0], [1, 9]] } });
    let args = json!({ "path": "c", "scene": "title", "tracks": tracks });
    let (ok, out) = project.call("set_timing", args).await;
    assert!(ok && out["newIds"].as_object().unwrap().len() == 2, "{out}");
    assert!(out.get("problems").is_none(), "{out}");
}

#[tokio::test(flavor = "multi_thread")]
async fn refuses_a_field_of_another_kind() {
    let project = drawn().await;
    for (tool, field, value) in [
        ("write_scene", "timeline", json!("{\"tracks\":{}}")),
        ("write_scene", "edits", json!("x")),
        ("set_timing", "seconds", json!("4")),
        ("set_timing", "tracks", json!([])),
        ("set_timing", "tracks", json!({ "late": "gone" })),
        ("set_timing", "camera", json!("zoom")),
        ("edit_clip", "remove", json!("title")),
        ("export", "height", json!("720")),
        ("look", "at", json!(1.5)),
    ] {
        let mut args = json!({ "path": "c" });
        if tool != "edit_clip" {
            args["scene"] = json!("title");
        }
        if field == "timeline" {
            args["source"] = json!(SCENE);
        }
        args[field] = value;
        let (ok, out) = project.call(tool, args).await;
        assert!(!ok && out.to_string().contains("must be"), "{tool} {field}: {out}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn says_what_would_not_play() {
    let project = drawn().await;
    let (ok, said) = project
        .call(
            "write_scene",
            json!({ "path": "c", "scene": "title", "timeline": { "tracks": {
                "gone": { "enter": { "at": 0, "dur": 1 } }, "late": { "enter": { "at": 9, "dur": 1 } } } } }),
        )
        .await;
    assert!(ok, "{said}");
    let problems = said["problems"].to_string();
    assert!(
        problems.contains("no element has that") && problems.contains("9 s is after"),
        "{said}"
    );
}

/// The frames of the scene `title`, as numbers that differ when the pixels do.
fn frames(project: &Project, contents: &motion_canvas::live::Contents) -> Vec<u64> {
    let kit =
        canvas_engine::kits::load(&support::starter(), canvas_engine::kits::KitSource::Plugin);
    let (style, problems) = Style::read(Some(&kit.unwrap()), &contents.clip.theme);
    assert!(problems.is_empty(), "{problems:?}");
    let scene = contents.clip.scene("title").unwrap();
    let root: &Path = project.root();
    let scene = ready(contents, scene, &style, root, &root.join("c")).unwrap();
    let mut out = Vec::new();
    let frames = Frames { fps: 4, range: 0..12, scale: 0.25 };
    let renderer = Renderer { program: support::program(), ..Renderer::default() };
    let notes = renderer.draw(&scene, &frames, |frame| {
        let mut hash = DefaultHasher::new();
        frame.pixels.hash(&mut hash);
        out.push(hash.finish());
        Ok(())
    });
    assert_eq!(notes.unwrap(), Default::default());
    out
}

#[tokio::test(flavor = "multi_thread")]
async fn one_change_changes_only_the_frames_that_show_it() {
    let project = drawn().await;
    let live = project.live().await;
    let different = |was: &[u64], now: &[u64]| -> Vec<usize> {
        (0..was.len()).filter(|n| was[*n] != now[*n]).collect()
    };
    let first = frames(&project, &project.contents(live.doc()));
    assert_eq!(frames(&project, &project.contents(live.doc())), first);

    // The words arrive at 2 s, which is frame 8, and can be seen from the frame after.
    let word = json!({ "path": "c", "scene": "title", "element": "late", "text": "of nothing" });
    assert!(project.call("set_text", word).await.0);
    let second = frames(&project, &project.contents(live.doc()));
    assert_eq!(different(&first, &second), [9, 10, 11]);

    // The number counts from 0.2 s.
    let number = json!({ "path": "c", "scene": "title",
        "tracks": { "total": { "--days": [[0.2, 0], [1, 12]] } } });
    assert!(project.call("set_timing", number).await.0);
    let third = frames(&project, &project.contents(live.doc()));
    let changed = different(&second, &third);
    assert!(changed.iter().all(|n| *n >= 1) && changed.contains(&11), "{changed:?}");

    // A longer entrance: the words have arrived at 2.5 s, now at 2.75 s.
    let time = json!({ "path": "c", "scene": "title",
        "tracks": { "late": { "enter": { "dur": 0.75 } } } });
    assert!(project.call("set_timing", time).await.0);
    let fourth = frames(&project, &project.contents(live.doc()));
    assert_eq!(different(&third, &fourth), [9, 10]);
}

#[tokio::test(flavor = "multi_thread")]
async fn exports_a_scene_and_shows_its_frames() {
    let project = Project::drawing_with(Some(support::program()));
    for (scene, words) in [("title", "One"), ("chart", "Two")] {
        let source = format!(
            "export default () => <text data-dc-id=\"t\" x={{99}} y={{500}} fontSize={{200}}>{words}</text>;"
        );
        let args = json!({ "path": "c", "scene": scene, "source": source });
        assert!(project.call("write_scene", args).await.0);
    }
    let short = json!({ "path": "c", "change": [
        { "id": "title", "seconds": 0.2 }, { "id": "chart", "seconds": 0.3 } ] });
    assert!(project.call("edit_clip", short).await.0);
    let (ok, said) =
        project.call("look", json!({ "path": "c", "scene": "title", "at": [0, 9] })).await;
    assert!(ok, "{said}");
    assert_eq!(said["at"], json!([0.0, 0.167]));

    let (ok, said) = project.call("export", json!({ "path": "c", "height": 720 })).await;
    if canvas_motion::Ffmpeg::find().is_none() {
        assert!(!ok && said.as_str().unwrap().contains("no ffmpeg"), "{said}");
        return;
    }
    assert!(ok, "{said}");
    assert_eq!(said["file"], "c/build/onboarding.mp4");
    assert_eq!(
        (&said["frames"], &said["width"], &said["height"]),
        (&json!(15), &json!(1280), &json!(720))
    );
    let bytes = std::fs::read(project.root().join("c/build/onboarding.mp4")).unwrap();
    assert_eq!(&bytes[4..8], b"ftyp");

    let (ok, said) =
        project.call("export", json!({ "path": "c", "scene": "chart", "fps": 60 })).await;
    assert!(ok, "{said}");
    assert_eq!(
        (&said["file"], &said["frames"]),
        (&json!("c/build/onboarding-chart.mp4"), &json!(18))
    );

    write(project.root(), "c/scenes/title.tsx", "export default () => { throw new Error('no'); };");
    let (ok, said) = project.call("export", json!({ "path": "c" })).await;
    assert!(!ok && said.as_str().unwrap().contains("“Title” could not be exported"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
async fn writes_the_script_scene_by_scene() {
    let project = Project::new();
    let live = project.live().await;
    let (_, outline) = project.call("outline", json!({ "path": "c" })).await;
    assert_eq!(outline["narrationWithoutScene"], "One.\nTwo.\nThree.\nFour.");
    let words = json!({ "chart": "It got worse.", "title": "Fifteen days." });
    let (ok, out) = project.call("set_script", json!({ "path": "c", "narration": words })).await;
    assert!(ok, "{out}");
    assert_eq!(out["scenes"][1]["narration"], "It got worse.");
    let written =
        "One.\nTwo.\nThree.\nFour.\n\n## title\n\nFifteen days.\n\n## chart\n\nIt got worse.\n";
    until(|| project.text("c/script.md") == written).await;
    let (_, read) = project.call("read_scene", json!({ "path": "c", "scene": "title" })).await;
    assert_eq!(read["narration"], "Fifteen days.");

    let history = project.module.store().history(live.doc()).unwrap();
    assert_eq!(history.depth().undo, 1);
    let before = project.contents(live.doc());
    let nope = json!({ "title": "Other", "nope": "x" });
    let (ok, why) = project.call("set_script", json!({ "path": "c", "narration": nope })).await;
    assert!(!ok && why.as_str().unwrap().contains("There is no scene `nope`"), "{why}");
    assert_eq!(project.contents(live.doc()), before);

    let long = json!({ "chart": "word ".repeat(20) });
    let (_, out) = project.call("set_script", json!({ "path": "c", "narration": long })).await;
    assert!(out["problems"].to_string().contains("takes about 8 seconds to say"), "{out}");

    // A scene that goes takes its words along, and nobody has to speak in one.
    let (ok, _) = project.call("edit_clip", json!({ "path": "c", "remove": ["title"] })).await;
    assert!(ok && !project.contents(live.doc()).files["script.md"].contains("title"));
    let silent = json!({ "path": "c", "narration": { "chart": null } });
    let (_, out) = project.call("set_script", silent).await;
    assert!(out["scenes"][0].get("narration").is_none(), "{out}");
}

#[tokio::test(flavor = "multi_thread")]
async fn merges_a_scene_with_the_next_and_keeps_what_both_have() {
    let project = Project::new();
    let live = project.live().await;
    support::change(&project, live.doc(), "claude", |c| {
        for (id, more) in [("hit", json!({ "at": 0.5 })), ("land", json!({ "element": "bar" }))] {
            let mut cue = json!({ "id": id, "kind": "effect", "scene": "chart", "preset": "tick" });
            cue.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            c.clip.audio.push(serde_json::from_value(cue).unwrap());
        }
    });
    let said = json!({ "title": "First.", "chart": "Then." });
    project.call("set_script", json!({ "path": "c", "narration": said })).await;
    let cues = ["title", "chart"].map(|id| json!({ "scene": id, "at": 0, "until": 1, "text": id }));
    project.call("set_captions", json!({ "path": "c", "cues": cues })).await;
    let args =
        json!({ "path": "c", "merge": ["title"], "change": [{ "id": "title", "words": "Both" }] });
    let (ok, out) = project.call("edit_clip", args).await;
    assert!(ok, "{out}");
    assert_eq!(out["scenes"].as_array().unwrap().len(), 1);
    let scene = &out["scenes"][0];
    assert_eq!((&scene["id"], &scene["seconds"]), (&json!("title"), &json!(7.5)));
    assert_eq!((&scene["narration"], &scene["words"]), (&json!("First.\n\nThen."), &json!("Both")));
    let audio = out["audio"].as_array().unwrap();
    assert!(audio.iter().all(|cue| cue["scene"] == "title"), "{out}");
    assert_eq!((&audio[0]["at"], audio[1].get("at")), (&json!(3.5), None));
    let (_, scene) = project.call("read_scene", json!({ "path": "c", "scene": "title" })).await;
    let captions = &scene["captions"]["en"];
    assert_eq!((&captions[0]["at"], &captions[1]["at"]), (&json!(0.0), &json!(3.0)), "{scene}");
    assert_eq!(captions[1]["text"], "chart");
    let (ok, why) = project.call("edit_clip", json!({ "path": "c", "merge": ["title"] })).await;
    assert!(!ok && why.as_str().unwrap().contains("last scene"), "{why}");
}
