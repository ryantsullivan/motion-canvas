//! What the check says of a scene as it looks: five things that are planted, and the clips that ship.

mod support;

use serde_json::{Value, json};
use support::Project;

async fn check(project: &Project, path: &str) -> Vec<(String, String, String)> {
    let (ok, said) = project.call("check", json!({ "path": path })).await;
    assert!(ok, "{said}");
    let text = |found: &Value, key: &str| found[key].as_str().unwrap_or_default().to_string();
    let all = said["findings"].as_array().unwrap().iter();
    all.map(|found| (text(found, "kind"), text(found, "element"), text(found, "message"))).collect()
}

const PLANTED: &str = r##"import { color, font } from '@kit';

export default function Title() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="long" x={900} y={200} fontSize={90} fill={color.text}>This goes on past the right edge</text>
      <text data-dc-id="small" x={160} y={400} fontSize={16} fill={color.text}>Source</text>
      <text data-dc-id="faint" x={160} y={600} fontSize={80} fill={color.border}>Faint</text>
      <text data-dc-id="fine" x={160} y={800} fontSize={80} fill={color.text}>Fine</text>
      <circle data-dc-id="dot" cx={1500} cy={800} r={40 + Math.random()} fill="#ff00aa" />
    </g>
  );
}
"##;

#[tokio::test(flavor = "multi_thread")]
async fn finds_what_is_hard_to_read_or_not_of_the_kit() {
    let project = Project::new();
    let scene = |source: &str, timeline: Value| json!({ "path": "c", "scene": "title", "source": source, "mode": "direct", "timeline": timeline });
    let still = json!({ "version": 1, "tracks": {} });
    let (ok, said) = project.call("write_scene", scene(PLANTED, still)).await;
    assert!(ok, "{said}");
    let found = check(&project, "c").await;
    let short: Vec<_> = found.iter().map(|(kind, element, _)| (&**kind, &**element)).collect();
    let all = [
        ("words", "long"),
        ("words", "small"),
        ("words", "faint"),
        ("color", "dot"),
        ("clock", ""),
    ];
    assert_eq!(short, all, "{found:#?}");
    for (at, says) in ["runs off the frame", "16 pixels", "hardly stands out", "#ff00aa", "Line 11"]
        .into_iter()
        .enumerate()
    {
        assert!(found[at].2.contains(says), "{}", found[at].2);
    }

    // What a camera leaves outside is outside on purpose, and faint is faint all the same.
    let near = json!({ "version": 1, "tracks": {}, "camera": { "zoom": [[0, 2]] } });
    let (ok, said) = project.call("write_scene", scene(PLANTED, near)).await;
    assert!(ok, "{said}");
    let found = check(&project, "c").await;
    let elements: Vec<_> = found.iter().map(|(_, element, _)| &**element).collect();
    assert!(!elements.contains(&"long") && !elements.contains(&"small"), "{found:#?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_export_in_another_shape_is_checked_in_that_shape() {
    let project = Project::new();
    let source = r##"import { color, font } from '@kit';
export default () => (
  <g fontFamily={font.sans}>
    <text data-dc-id="edge" x={100} y={200} fontSize={90} fill={color.text}>Edge</text>
    <text data-dc-id="middle" x={860} y={600} fontSize={30} fill={color.text}>Middle</text>
  </g>
);
"##;
    let still = json!({ "version": 1, "tracks": {} });
    let scene = json!({ "path": "c", "scene": "title", "source": source, "mode": "direct", "timeline": still });
    let (ok, said) = project.call("write_scene", scene).await;
    assert!(ok, "{said}");
    let found = async |shape: Value| {
        let mut order =
            json!({ "path": "c", "format": "png", "scene": "title", "at": 0.1, "drawn": true });
        order.as_object_mut().unwrap().extend(shape.as_object().unwrap().clone());
        let (status, said) =
            project.ask_json("POST /api/motion/export/check", &order.to_string()).await;
        assert_eq!(status, 200, "{said}");
        let all = said["findings"].as_array().unwrap().iter();
        let words = all.filter(|it| it["kind"] == "words");
        words.map(|it| it["message"].as_str().unwrap().to_string()).collect::<Vec<_>>()
    };
    assert_eq!(found(json!({})).await, [""; 0]);
    let cut = found(json!({ "shape": "9:16", "fill": true })).await;
    assert!(cut.len() == 1 && cut[0].contains("“Edge” is cut off in this shape"), "{cut:?}");
    let small = found(json!({ "shape": "9:16" })).await;
    assert!(small.len() == 1 && small[0].contains("“Middle” is 30 pixels high"), "{small:?}");
    assert!(small[0].contains("Make it 43"), "{small:?}");
}

const QUIET: &str = r##"import { color, font } from '@kit';
import gone from '../media/gone.svg';

const Line = (props: { color: 'accent' }) => <rect width={9} height={9} fill={color[props.color]} />;

export default function Title() {
  return (
    <g fontFamily={font.sans}>
      <Line color="accent" />
      <mask id="part"><rect width={1920} height={1080} fill="#fefefe" /></mask>
      <rect data-dc-id="back" width={1920} height={1080} fill={color.canvas} stroke="tomato" mask="url(#part)" />
      <text data-dc-id="dim" x={160} y={200} fontSize={80} fill={color.text} opacity={0.2}>Source</text>
      <text data-dc-id="two" x={160} y={400} fontSize={80} fill={color.text}>Ten <tspan fill={color.border}>days</tspan></text>
      <text data-dc-id="late" x={160} y={600} fontSize={80} fill={color.text}>Late</text>
      <image href={gone} width={10} height={10} />
      <foreignObject data-dc-id="page" width={100} height={100}><p>Hello</p></foreignObject>
    </g>
  );
}
"##;

#[tokio::test(flavor = "multi_thread")]
async fn finds_what_is_dimmed_left_out_or_gone() {
    let project = Project::new();
    // The camera is at rest and shows all, and the last words are on their way out all the time.
    let timeline = json!({
        "version": 1,
        "tracks": { "late": { "opacity": [[0, 0.1], [6, 0.3]] } },
        "camera": { "zoom": [[0, 1]] },
    });
    let write = |source: String| json!({ "path": "c", "scene": "title", "source": source, "mode": "direct", "timeline": timeline });
    let whole =
        QUIET.replace("import gone from '../media/gone.svg';\n", "").replace("{gone}", "\"\"");
    let (ok, said) = project.call("write_scene", write(whole)).await;
    assert!(ok, "{said}");
    let found = check(&project, "c").await;
    let short: Vec<_> = found.iter().map(|(kind, element, _)| (&**kind, &**element)).collect();
    assert_eq!(
        short,
        [("scene", ""), ("words", "dim"), ("words", "two/tspan"), ("color", "back")],
        "{found:#?}"
    );
    assert!(found[0].2.contains("HTML"), "{}", found[0].2);
    assert!(found[2].2.contains("has “days”"), "{}", found[2].2);

    // A picture that has gone missing stops the scene, though its code is fine.
    let (_, said) = project.call("write_scene", write(QUIET.into())).await;
    let found = check(&project, "c").await;
    let scene = found.iter().find(|(kind, ..)| kind == "scene");
    assert!(scene.is_some_and(|scene| scene.2.contains("gone.svg")), "{said} {found:#?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn has_nothing_to_say_of_the_clips_that_ship() {
    let project = Project::new();
    let mut wrong = Vec::new();
    for template in [
        "explainer",
        "animated-chart",
        "walkthrough",
        "title-card",
        "before-and-after",
        "data-story",
    ] {
        for theme in ["light", "dark"] {
            let path = format!("{template}-{theme}");
            let made = json!({ "path": path, "title": "Mine", "template": template });
            let (ok, said) = project.call("new_clip", made).await;
            assert!(ok, "{said}");
            let dark = json!({ "path": path, "theme": theme });
            assert!(project.call("edit_clip", dark).await.0);
            let found = check(&project, &path).await.into_iter();
            wrong.extend(
                found
                    .filter(|(kind, ..)| {
                        ["words", "color", "clock", "pace", "still", "scene"].contains(&&**kind)
                    })
                    .map(|(_, _, message)| format!("{path}: {message}")),
            );
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn says_which_letters_no_font_has() {
    let project = Project::new();
    let text = |id: &str, y: u32, says: &str| {
        format!(
            "<text data-dc-id=\"{id}\" x={{160}} y={{{y}}} fontSize={{90}} fill={{color.text}}>{says}</text>"
        )
    };
    let source = format!(
        "import {{ color, font }} from '@kit';\nexport default () => (\n<g fontFamily={{font.sans}}>\n<rect width={{1920}} height={{1080}} fill={{color.canvas}} />\n{}\n{}\n</g>);\n",
        text("both", 300, "Hello ᏣᎳ 𓀀 and 你好 🎉"),
        text("latin", 600, "Čaj, café – naïve"),
    );
    let scene = json!({ "path": "c", "scene": "title", "source": source, "mode": "direct", "timeline": { "version": 1, "tracks": {} } });
    let (ok, said) = project.call("write_scene", scene).await;
    assert!(ok, "{said}");
    let cues = json!([{ "scene": "title", "at": 0, "until": 1, "text": "مرحبا ᎩᏍ" }]);
    let (ok, said) = project
        .call(
            "set_captions",
            json!({ "path": "c", "cues": cues, "look": { "size": "large" }, "mode": "direct" }),
        )
        .await;
    assert!(ok, "{said}");
    // A look that nothing would draw is refused, and leaves the one that was there.
    for look in [json!({ "size": "huge" }), json!({ "color": "red" }), json!({ "font": "x" })] {
        let (ok, said) = project.call("set_captions", json!({ "path": "c", "look": look })).await;
        assert!(!ok, "{said}");
    }
    let band = json!({ "path": "c", "look": { "behind": "band" }, "mode": "direct" });
    let (ok, said) = project.call("set_captions", band).await;
    assert!(ok && said["look"] == json!({ "size": "large", "behind": "band" }), "{said}");
    let found = check(&project, "c").await;
    let letters: Vec<_> = found.iter().filter(|(kind, ..)| kind == "letters").collect();
    assert_eq!(letters.len(), 2, "{found:#?}");
    assert_eq!(letters[0].1, "both");
    assert!(letters[0].2.contains("for Ꮳ Ꮃ 𓀀:"), "{}", letters[0].2);
    assert!(letters[1].2.contains("the caption"), "{}", letters[1].2);
    // Said once, and not again by the drawing.
    assert!(!found.iter().any(|(.., says)| says.contains("No font here")), "{found:#?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_emoji_is_as_large_as_it_looks() {
    let project = Project::new();
    let source = r##"import { color, font } from '@kit';
export default () => (
  <g fontFamily={font.sans}>
    <text data-dc-id="party" x={300} y={400} fontSize={90} fill={color.text}>We did it 🎉 👩‍🚀 ❤️</text>
    <text data-dc-id="off" x={1700} y={700} fontSize={90} fill={color.text}>Off 🎉🎉🎉</text>
  </g>
);
"##;
    let still = json!({ "version": 1, "tracks": {} });
    let scene = json!({ "path": "c", "scene": "title", "source": source, "mode": "direct", "timeline": still });
    let (ok, said) = project.call("write_scene", scene).await;
    assert!(ok, "{said}");
    let found = check(&project, "c").await;
    let found = found.iter().filter(|(kind, ..)| kind != "still");
    let found: Vec<_> = found.map(|(_, element, _)| &**element).collect();
    assert_eq!(found, ["off"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn finds_an_empty_start_and_time_in_which_nothing_moves() {
    let project = Project::new();
    let source = "import { color, font } from '@kit';\nexport default () => (\n<g fontFamily={font.sans}>\n<rect width={1920} height={1080} fill={color.canvas} />\n<text data-dc-id=\"says\" x={160} y={500} fontSize={90} fill={color.text}>Three words here</text>\n</g>);\n";
    let write = |more: Value| {
        let tracks =
            json!({ "says": { "enter": { "preset": "fade", "at": 0.5, "dur": 0.4 }, "x": more } });
        json!({ "path": "c", "scene": "title", "source": source, "mode": "direct", "timeline": { "version": 1, "tracks": tracks } })
    };
    let still = |found: Vec<(String, String, String)>| -> Vec<String> {
        found.into_iter().filter(|(kind, ..)| kind == "still").map(|(.., says)| says).collect()
    };
    let longer =
        json!({ "path": "c", "change": [{ "id": "title", "seconds": 8 }], "mode": "direct" });
    let (ok, said) = project.call("edit_clip", longer).await;
    assert!(ok, "{said}");
    let (ok, said) = project.call("write_scene", write(json!([[0, 0]]))).await;
    assert!(ok, "{said}");
    let found = still(check(&project, "c").await);
    assert_eq!(found.len(), 2, "{found:?}");
    assert!(found[0].contains("begins with an empty frame"), "{found:?}");
    assert!(found[1].contains("Nothing moves") && found[1].contains("to 8.0 s"), "{found:?}");
    // Something that goes on moving is not dead time.
    let (ok, said) = project.call("write_scene", write(json!([[0, 0], [7.5, 400]]))).await;
    assert!(ok, "{said}");
    let found = still(check(&project, "c").await);
    assert_eq!(found.len(), 1, "{found:?}");

    // What waits until the scene has taken over is not late.
    let late = |begins: Value| json!({ "path": "c", "mode": "direct", "change": [{ "id": "title", "hidden": false }, { "id": "chart", "begins": begins }] });
    let source = source.replace("says", "later");
    let tracks = json!({ "later": { "enter": { "preset": "fade", "at": 0.6, "dur": 0.4 } } });
    let scene = json!({ "path": "c", "scene": "chart", "source": source, "mode": "direct", "timeline": { "version": 1, "tracks": tracks } });
    let (ok, said) = project.call("write_scene", scene).await;
    assert!(ok, "{said}");
    for (begins, late_by) in [(json!(null), 1), (json!({ "with": "fade", "seconds": 0.6 }), 0)] {
        let (ok, said) = project.call("edit_clip", late(begins)).await;
        assert!(ok, "{said}");
        let found = still(check(&project, "c").await);
        let blank = found.iter().filter(|says| says.contains("for its first"));
        assert_eq!(blank.count(), late_by, "{found:?}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn finds_words_at_the_edge_and_a_number_with_a_box() {
    let project = Project::new();
    let source = r##"import { color, font } from '@kit';
import { CountUp } from '@chart';
export default () => (
  <g fontFamily={font.sans}>
    <text data-dc-id="edge" x={1904} y={300} textAnchor="end" fontSize={90} fill={color.text}>Near</text>
    <text data-dc-id="room" x={1870} y={500} textAnchor="end" fontSize={90} fill={color.text}>Room</text>
    <CountUp data-dc-id="n" rows="n.csv" x={900} y={900} width={600} size={200} color={color.accent} />
  </g>
);
"##;
    let still = json!({ "version": 1, "tracks": {} });
    let rows = json!({ "path": "c", "file": "n.csv", "csv": "What,n\nMissed,72\n" });
    let (ok, said) = project.call("bind_data", rows).await;
    assert!(ok, "{said}");
    let scene = json!({ "path": "c", "scene": "title", "source": source, "mode": "direct", "timeline": still });
    let (ok, said) = project.call("write_scene", scene).await;
    assert!(ok, "{said}");
    let found = check(&project, "c").await;
    let of = |id: &str| -> Vec<&str> {
        found.iter().filter(|(_, element, _)| element == id).map(|(.., says)| &**says).collect()
    };
    assert!(of("edge").len() == 1 && of("edge")[0].contains("from the edge"), "{found:#?}");
    assert_eq!(of("room"), [""; 0], "{found:#?}");
    let number = of("n").join(" ");
    assert!(number.contains("`width`") && number.contains("`fill`"), "{found:#?}");

    let box_ = json!({ "path": "c", "file": "n.csv", "scene": "title", "element": "new", "chart": "CountUp", "props": { "width": 600 } });
    let (ok, said) = project.call("bind_data", box_).await;
    assert!(!ok && said.as_str().unwrap().contains("`x` is its middle"), "{said}");
}
