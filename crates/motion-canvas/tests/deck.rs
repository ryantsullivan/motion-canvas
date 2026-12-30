//! A deck as an animatic, with a stand-in for the canvas that draws decks.

mod support;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use canvas_engine::docs::Persist;
use canvas_engine::yrs::Doc;
use canvas_engine::{
    EmbedRequest, EmbedView, Engine, Module, ToolError, ToolOutput, ToolSpec, async_trait,
};
use serde_json::{Value, json};
use support::{Project, until, write};

struct Nothing;

impl Persist for Nothing {
    fn load(&self, _: &str, _: &Doc) -> anyhow::Result<()> {
        Ok(())
    }
    fn save(&self, _: &str, _: &Doc) -> anyhow::Result<Vec<PathBuf>> {
        Ok(Vec::new())
    }
    fn watch_paths(&self, _: &str) -> Vec<PathBuf> {
        Vec::new()
    }
    fn merge_from_disk(&self, _: &str, _: &Doc, _: &[PathBuf]) -> anyhow::Result<()> {
        Ok(())
    }
}

/// Draws a slide as its id in a font that it does not send along. It has no slide `gone`.
struct Decks;

#[async_trait]
impl Module for Decks {
    fn kind(&self) -> &'static str {
        "deck"
    }
    fn owns(&self, path: &str) -> bool {
        path.ends_with(".deck")
    }
    fn persist(&self) -> Arc<dyn Persist> {
        Arc::new(Nothing)
    }
    fn tools(&self) -> Vec<ToolSpec> {
        Vec::new()
    }
    async fn call(&self, _: &Arc<Engine>, name: &str, _: Value) -> Result<ToolOutput, ToolError> {
        Err(ToolError::new(name))
    }
    async fn embed(&self, _: &Arc<Engine>, request: &EmbedRequest) -> Result<EmbedView, ToolError> {
        let id = request.view.clone().unwrap();
        if id == "s-gone" {
            return Err(ToolError::new("There is no such slide."));
        }
        let (w, h) = (request.width, request.height);
        let svg = format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><rect width="{w}" height="{h}" fill="#102030"/><text x="90" y="500" font-family="Office Sans, sans-serif" font-size="200" fill="#ffffff">{id}</text></svg>"##
        );
        Ok(EmbedView { svg, title: id, ..EmbedView::default() })
    }
}

fn write_deck(root: &Path) {
    // As older versions of the deck canvas kept a slide.
    let old = |id: &str, title: &str| {
        let slide = json!({ "id": id, "layout": "title-only", "elements": [
            { "id": "e-1", "type": "text", "text": "Not this" },
            { "id": "e-title", "zone": "title", "type": "text", "text": title }
        ] });
        write(root, &format!("decks/review.deck/slides/{id}.json"), &slide.to_string());
    };
    let deck = json!({ "version": 1, "title": "Access review", "slides": ["s-a", "s-b", "s-gone"], "skipped": ["s-b"] });
    write(root, "decks/review.deck/deck.json", &deck.to_string());
    let slide = "<section data-layout=\"title-only\">\n<p id=\"e-1\">Not this</p>\n<h1 id=\"e-title\" data-zone=\"title\"><b>Fifteen</b> days to wait</h1>\n</section>\n";
    write(root, "decks/review.deck/slides/s-a.html", slide);
    // That canvas passes over the old file of a slide that has a new one.
    old("s-a", "Long ago");
    old("s-b", "**Fifteen** days to wait");
    let notes = format!("## Opening\n\n- {}\n", "word ".repeat(20));
    write(root, "decks/review.deck/notes/s-a.md", &notes);
}

fn with_decks() -> Project {
    let mut project = Project::drawing_with(Some(support::program()));
    write_deck(project.root());
    let config = project.engine.config.clone();
    let modules: Vec<Arc<dyn Module>> = vec![Arc::new(project.module.clone()), Arc::new(Decks)];
    project.engine = Engine::new(config, modules, canvas_engine::Fonts::new()).unwrap();
    project
}

#[tokio::test(flavor = "multi_thread")]
async fn makes_a_scene_of_each_slide() {
    let project = with_decks();
    let (ok, out) = project.call("import_deck", json!({ "deck": "decks/review.deck" })).await;
    assert!(ok, "{out}");
    assert_eq!(
        (&out["path"], &out["title"]),
        (&json!("clips/access-review"), &json!("Access review"))
    );
    let scenes = out["scenes"].as_array().unwrap();
    let ids: Vec<_> = scenes.iter().map(|scene| scene["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["fifteen-days-to-wait", "fifteen-days-to-wait-2", "slide-3"]);
    // Twenty-one words take 8.4 seconds, and there is a breath after them.
    assert_eq!((&scenes[0]["seconds"], &scenes[1]["seconds"]), (&json!(9), &json!(5)));
    assert_eq!((&scenes[1]["hidden"], &scenes[2]["built"]), (&json!(true), &json!(false)));
    assert!(scenes[0]["narration"].as_str().unwrap().starts_with("Opening\n\nword word"));
    let notes = out["notes"].to_string();
    assert!(notes.contains("1 of the 3 slides") && notes.contains("no such slide"), "{notes}");
    assert!(notes.contains("Office Sans"), "{notes}");

    let picture =
        std::fs::read(project.root().join("clips/access-review/media/fifteen-days-to-wait.png"));
    let picture = picture.unwrap();
    // Its size is in the first part of the file.
    let side = |at: usize| u32::from_be_bytes(picture[at..at + 4].try_into().unwrap());
    assert_eq!((side(16), side(20)), (3840, 2160));
    let (ok, seen) = project
        .call("look", json!({ "path": "clips/access-review", "scene": "fifteen-days-to-wait" }))
        .await;
    assert!(ok, "{seen}");
    until(|| {
        let file = project.root().join("clips/access-review/script.md");
        std::fs::read_to_string(file).is_ok_and(|script| script.contains("word word"))
    })
    .await;
    // The import is where the clip begins, and the deck stays as it was.
    let live = project.engine.docs.get("motion:clips/access-review").unwrap();
    assert_eq!(project.module.store().history(live.doc()).unwrap().depth().undo, 0);

    // The next one gets a folder of its own, and one that is taken is refused.
    let (_, again) =
        project.call("import_deck", json!({ "deck": "decks/review.deck/deck.json" })).await;
    assert_eq!(again["path"], "clips/access-review-2");
    let taken = json!({ "deck": "decks/review.deck", "path": "c" });
    let (ok, why) = project.call("import_deck", taken).await;
    assert!(!ok && why.as_str().unwrap().contains("already"), "{why}");
    // A picture that somebody has put there stays.
    write(project.root(), "clips/kept/media/slide-3.png", "mine");
    let kept = json!({ "deck": "decks/review.deck", "path": "clips/kept" });
    let (ok, why) = project.call("import_deck", kept).await;
    assert!(!ok && why.as_str().unwrap().contains("clips/kept/media/slide-3.png"), "{why}");
    assert_eq!(project.text("clips/kept/media/slide-3.png"), "mine");
}

#[tokio::test(flavor = "multi_thread")]
async fn makes_cards_when_nothing_draws_decks() {
    let project = Project::new();
    write_deck(project.root());
    let (ok, out) = project.call("import_deck", json!({ "deck": "decks/review.deck" })).await;
    assert!(ok, "{out}");
    let scenes = out["scenes"].as_array().unwrap();
    assert!(scenes.len() == 3 && scenes.iter().all(|scene| scene["built"] == false), "{out}");
    assert!(out["notes"].to_string().contains("Install the deck canvas"), "{out}");
    for (deck, why) in
        [("decks", "no deck at"), ("../x.deck", "must be the folder"), (".", "must be")]
    {
        let (ok, said) = project.call("import_deck", json!({ "deck": deck })).await;
        assert!(!ok && said.as_str().unwrap().contains(why), "{deck}: {said}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_deck_fills_the_empty_clip_that_the_person_came_from() {
    let project = with_decks();
    let (_, made) =
        project.ask_json("POST /api/motion/clips", r#"{ "title": "Our review" }"#).await;
    assert_eq!(made["path"], "clips/our-review");
    let live = project.engine.docs.open("motion:clips/our-review").await.unwrap();
    let fill = json!({ "path": "decks/review.deck", "over": "clips/our-review" }).to_string();
    let (status, filled) = project.ask_json("POST /api/motion/decks", &fill).await;
    assert_eq!((status, &filled["path"]), (200, &json!("clips/our-review")), "{filled}");
    let clip = project.contents(live.doc()).clip;
    assert_eq!(clip.title, "Our review");
    let slides = clip.scenes.len();
    assert!(slides > 0);

    // It has something in it now, so the next one goes beside it.
    let (_, beside) = project.ask_json("POST /api/motion/decks", &fill).await;
    assert_ne!(beside["path"], "clips/our-review");
    assert_eq!(project.contents(live.doc()).clip.scenes.len(), slides);
}
