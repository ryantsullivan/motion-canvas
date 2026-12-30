//! Which kit a clip is shown with.

use std::path::Path;

use canvas_engine::kits::{KitSearch, check_kit};
use motion_canvas::kit::{Kits, STARTER};

fn starter() -> std::path::PathBuf {
    Path::new(&std::env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("../../starter-kit/kit")
}

/// The kits of a project with a brand kit named by hand, and these settings.
fn project(root: &Path, config: &str) -> Kits {
    let brand = root.join("kits/acme/kit");
    std::fs::create_dir_all(&brand).unwrap();
    let kit = r#"{"canvasKit":1,"id":"acme","label":"Acme","version":"1.2.0","tokens":{}}"#;
    std::fs::write(brand.join("kit.json"), kit).unwrap();
    std::fs::create_dir_all(root.join(".canvas")).unwrap();
    std::fs::write(root.join(".canvas/config.json"), config).unwrap();
    let search = KitSearch {
        root: Some(root.into()),
        local: Some(root.join("kits/acme")),
        ..Default::default()
    };
    Kits { starter: Some(starter()), search }
}

fn shown(kits: &Kits, id: &str) -> (String, String) {
    let it = kits.for_clip(id);
    (it.kit.unwrap().id, it.problems.join(" "))
}

#[test]
fn the_starter_kit_is_sound() {
    let (kit, check) = check_kit(&starter());
    assert_eq!(check.errors, Vec::<String>::new());
    assert_eq!(check.warnings, Vec::<String>::new());
    assert_eq!(kit.unwrap().id, STARTER);
}

#[test]
fn a_clip_gets_its_kit_or_the_starter_with_the_reason() {
    let dir = tempfile::tempdir().unwrap();
    let kits = project(dir.path(), "{}");
    assert_eq!(shown(&kits, STARTER), (STARTER.into(), "".into()));
    assert_eq!(shown(&kits, "acme"), ("acme".into(), "".into()));
    let (kit, why) = shown(&kits, "gone");
    assert_eq!(kit, STARTER);
    assert_eq!(why, "The kit `gone` is not installed. The starter kit is shown in its place.");
}

#[test]
fn a_locked_project_keeps_to_its_kit() {
    let dir = tempfile::tempdir().unwrap();
    let kits = project(dir.path(), r#"{"kit":"acme","kitVersions":"^2.0.0","locked":true}"#);
    let (kit, why) = shown(&kits, STARTER);
    assert_eq!(kit, "acme");
    assert!(why.contains("in place of `starter`") && why.contains("1.2.0"), "{why}");
    assert!(kits.all().kits.iter().all(|kit| kit.id == "acme"));
}

#[test]
fn a_broken_copy_of_the_starter_kit_is_not_hidden() {
    let dir = tempfile::tempdir().unwrap();
    let mut kits = project(dir.path(), "{}");
    let copy = dir.path().join("copy");
    std::fs::create_dir_all(&copy).unwrap();
    std::fs::write(copy.join("kit.json"), r#"{"canvasKit":1,"id":"starter","label":"Mine"}"#)
        .unwrap();
    kits.search.local = Some(copy);
    let (kit, why) = shown(&kits, STARTER);
    assert_eq!(kit, STARTER);
    assert!(
        why.starts_with("The kit `starter` cannot be used.") && why.contains("Another copy"),
        "{why}"
    );
}
