//! A drawing that scenes share: it is written once, and every scene that uses it changes with it.

mod support;

use serde_json::{Value, json};
use support::Project;

const LOAF: &str = "import { chart } from '@kit';\nexport default function Loaf({ size = 100 }) {\n  return <circle r={size} fill={chart[0]} />;\n}\n";
const SCENE: &str = "import { color } from '@kit';\nimport Loaf from '../parts/loaf';\n\nexport default function Title() {\n  return (\n    <g>\n      <rect width={1920} height={1080} fill={color.canvas} />\n      <g data-dc-id=\"loaf\" transform=\"translate(900 500)\"><Loaf size={200} /></g>\n    </g>\n  );\n}\n";

async fn undrawn(project: &Project) -> Vec<String> {
    let (ok, said) = project.call("check", json!({ "path": "c" })).await;
    assert!(ok, "{said}");
    let found = said["findings"].as_array().unwrap().iter().filter(|it| it["kind"] == "scene");
    found.map(|it| it["message"].as_str().unwrap().to_string()).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn scenes_share_a_drawing() {
    let project = Project::new();
    let write = json!({ "path": "c", "scene": "title", "source": SCENE, "mode": "direct" });
    let (ok, said) = project.call("write_scene", write).await;
    assert!(ok && said["problems"][0].as_str().unwrap().contains("write_part"), "{said}");
    let missing = undrawn(&project).await;
    assert!(missing.iter().any(|why| why.contains("`loaf`")), "{missing:?}");

    let part = |more: Value| {
        let mut args = json!({ "path": "c", "part": "loaf", "mode": "direct" });
        args.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        args
    };
    let (ok, said) = project.call("write_part", part(json!({ "source": LOAF }))).await;
    assert!(ok && said["usedIn"] == json!(["title"]), "{said}");
    assert_eq!(undrawn(&project).await, [""; 0]);

    let edit = json!([{ "old": "<circle r={size}", "new": "<circle r={size / 2}" }]);
    let (ok, said) = project.call("write_part", part(json!({ "edits": edit }))).await;
    assert!(ok, "{said}");
    let (_, clip) = project.call("outline", json!({ "path": "c" })).await;
    assert!(clip["files"].as_array().unwrap().contains(&json!("parts/loaf.tsx")), "{clip}");

    // Its colors are held to the kit too, by their names as well, and what a mask is drawn with is none.
    let odd = LOAF
        .replace("fill={chart[0]}", "fill=\"red\"")
        .replace("return <circle", "return <g><mask id=\"m\"><rect fill=\"#fff\" /></mask><circle")
        .replace("/>;", "/></g>;");
    let (ok, said) = project.call("write_part", part(json!({ "source": odd }))).await;
    assert!(ok, "{said}");
    let (_, said) = project.call("check", json!({ "path": "c" })).await;
    let colors = said["findings"].as_array().unwrap().iter().filter(|it| it["kind"] == "color");
    let colors: Vec<_> = colors.map(|it| it["message"].as_str().unwrap()).collect();
    assert!(colors.len() == 1 && colors[0].contains("red, in the shared drawing `loaf`"), "{said}");

    // What cannot be drawn is not written.
    for source in ["export const a = 1;", "import x from 'left-pad';\nexport default () => <g />;"]
    {
        let (ok, said) = project.call("write_part", part(json!({ "source": source }))).await;
        assert!(!ok, "{said}");
    }
    let bad = json!({ "path": "c", "part": "../x", "source": LOAF });
    assert!(!project.call("write_part", bad).await.0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_drawing_can_be_suggested() {
    let project = Project::new();
    let args = json!({ "path": "c", "part": "loaf", "source": LOAF, "mode": "suggest" });
    let (ok, said) = project.call("write_part", args).await;
    assert!(ok, "{said}");
    let (_, clip) = project.call("outline", json!({ "path": "c" })).await;
    assert!(!clip["files"].to_string().contains("loaf"), "{clip}");
    assert!(clip["suggestions"].as_array().is_some_and(|all| !all.is_empty()), "{clip}");

    // A scene that shows it does not fit before it, and goes together with it in one suggestion.
    let id = &clip["suggestions"][0]["id"];
    let scene = |more: Value| {
        let mut args = json!({ "path": "c", "scene": "title", "source": SCENE, "mode": "suggest" });
        args.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        args
    };
    let (_, said) = project.call("write_scene", scene(json!({}))).await;
    assert!(
        said.to_string().contains(&format!("The suggestion `{}`", id.as_str().unwrap())),
        "{said}"
    );
    let (_, clip) = project.call("outline", json!({ "path": "c" })).await;
    let alone = &clip["suggestions"][1];
    assert!(alone["problem"].as_str().unwrap().contains("which is not in the clip yet"), "{clip}");
    let take = json!({ "path": "c", "ids": [alone["id"]], "accept": false });
    let (ok, said) = project.call("resolve_suggestion", take).await;
    assert!(ok, "{said}");
    let (ok, said) = project.call("write_scene", scene(json!({ "suggestion": id }))).await;
    assert!(ok, "{said}");
    let (_, clip) = project.call("outline", json!({ "path": "c" })).await;
    let all = clip["suggestions"].as_array().unwrap();
    assert!(all.len() == 1 && all[0].get("problem").is_none(), "{clip}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_scene_and_its_drawing_go_in_together_whichever_came_first() {
    let project = Project::new();
    let scene = json!({ "path": "c", "scene": "title", "source": SCENE, "mode": "suggest" });
    let part = json!({ "path": "c", "part": "loaf", "source": LOAF, "mode": "suggest" });
    assert!(project.call("write_scene", scene).await.0);
    assert!(project.call("write_part", part).await.0);
    let (_, clip) = project.call("outline", json!({ "path": "c" })).await;
    let ids: Vec<_> = clip["suggestions"].as_array().unwrap().iter().map(|it| &it["id"]).collect();
    let accept = json!({ "path": "c", "ids": ids, "accept": true });
    let (ok, said) = project.call("resolve_suggestion", accept).await;
    assert!(ok, "{said}");
    assert_eq!(undrawn(&project).await, [""; 0]);
    let (_, clip) = project.call("outline", json!({ "path": "c" })).await;
    assert!(clip["suggestions"].as_array().is_none_or(|all| all.is_empty()), "{clip}");
}
