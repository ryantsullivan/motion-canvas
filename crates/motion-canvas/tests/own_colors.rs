//! A clip without a brand kit has colors of its own, and one with a brand kit keeps those of the brand.

mod support;

use serde_json::json;
use support::Project;

const SCENE: &str = "import { color } from '@kit';\n\nexport default function Title() {\n  return (\n    <g>\n      <rect width={1920} height={1080} fill={color.canvas} />\n      <circle data-dc-id=\"loaf\" cx={960} cy={540} r={200} fill={color.crust} />\n    </g>\n  );\n}\n";

#[tokio::test(flavor = "multi_thread")]
async fn a_clip_has_colors_of_its_own() {
    let project = Project::new();
    let colors =
        json!({ "canvas": "#23304d", "text": "#f6e7cf", "accent": "#e8a13c", "crust": "#b5682a" });
    let clip = json!({ "path": "clips/own", "title": "Own", "colors": colors, "scenes": [{ "id": "title", "name": "Title", "seconds": 3 }] });
    let (ok, said) = project.call("new_clip", clip).await;
    assert!(ok, "{said}");
    let (_, said) = project.call("open_clip", json!({ "path": "clips/own" })).await;
    let look = &said["look"];
    assert_eq!(
        (&look["color"]["crust"], &look["theme"]),
        (&json!("#b5682a"), &json!("dark")),
        "{look}"
    );
    assert_eq!(look["chart"][0], "#e8a13c");

    let write = json!({ "path": "clips/own", "scene": "title", "source": SCENE, "mode": "direct" });
    let (ok, said) = project.call("write_scene", write).await;
    assert!(ok, "{said}");
    let off = |said: &serde_json::Value| {
        let found = said["findings"].as_array().unwrap().iter();
        found.filter(|it| it["kind"] == "color" || it["kind"] == "scene").count()
    };
    let (_, said) = project.call("check", json!({ "path": "clips/own" })).await;
    assert_eq!(off(&said), 0, "{said}");

    // Refused, and nothing changes.
    let bad = json!({ "path": "clips/own", "colors": { "crust": "brown" }, "mode": "direct" });
    let (ok, said) = project.call("edit_clip", bad).await;
    assert!(!ok && said.to_string().contains("#rrggbb"), "{said}");

    // One is changed and another goes, and the rest stay.
    let some = json!({ "path": "clips/own", "colors": { "crust": "#a05020", "accent": null }, "mode": "direct" });
    let (ok, said) = project.call("edit_clip", some).await;
    let left = json!({ "canvas": "#23304d", "text": "#f6e7cf", "crust": "#a05020" });
    assert!(ok && said["colors"] == left, "{said}");

    let none = json!({ "path": "clips/own", "colors": null, "mode": "direct" });
    let (ok, said) = project.call("edit_clip", none).await;
    assert!(ok, "{said}");
    let (_, said) = project.call("open_clip", json!({ "path": "clips/own" })).await;
    assert_eq!(
        (&said["look"]["color"]["crust"], &said["look"]["theme"]),
        (&json!(null), &json!("light"))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_brand_kit_keeps_its_colors() {
    let project = Project::new();
    let brand = project.root().join("kits/acme/kit");
    std::fs::create_dir_all(&brand).unwrap();
    let kit = r#"{"canvasKit":1,"id":"acme","label":"Acme","version":"1.2.0","tokens":{}}"#;
    std::fs::write(brand.join("kit.json"), kit).unwrap();

    let colors = json!({ "canvas": "#23304d" });
    let clip = json!({ "path": "clips/a", "title": "A", "kit": "acme", "colors": colors });
    let (ok, said) = project.call("new_clip", clip).await;
    assert!(!ok && said.to_string().contains("brand kit `acme`"), "{said}");

    // One that had some and is given a brand looks like the brand.
    let clip = json!({ "path": "clips/a", "title": "A", "colors": colors });
    assert!(project.call("new_clip", clip).await.0);
    let brand = json!({ "path": "clips/a", "kit": "acme", "mode": "direct" });
    let (ok, said) = project.call("edit_clip", brand).await;
    assert!(ok, "{said}");
    let (_, said) = project.call("open_clip", json!({ "path": "clips/a" })).await;
    assert_ne!(said["look"]["color"]["canvas"], "#23304d");
}
