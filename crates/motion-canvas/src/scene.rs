//! One scene made ready to be drawn: compiled, with the kit and the pictures it imports.

use std::collections::BTreeMap;
use std::path::Path;

use canvas_motion::Scene as Drawn;
use clip_model::{Scene, code_file};

use crate::code;
use crate::data;
use crate::live::Contents;
use crate::parts::part_import;
use crate::store::inside;
use crate::style::{MODULE, Style};
use crate::timeline;

/// Where a scene's pictures are, as its code imports them: `../media/team.png`.
const MEDIA: &str = "../media/";

/// The largest picture a scene can show.
pub const LARGEST: u64 = 32 << 20;

/// What the code of a scene may import besides pictures and rows.
const KNOWN: [&str; 5] = ["react", "react/jsx-runtime", "@motion", MODULE, data::CHARTS];

/// The kinds of picture that both a page and the renderer draw.
pub fn picture_type(path: &str) -> Option<&'static str> {
    let (_, extension) = path.rsplit_once('.')?;
    Some(match extension.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

/// The path in the clip's folder of a picture that a scene imports.
pub fn media_path(import: &str) -> Option<&str> {
    import.strip_prefix(MEDIA)?;
    let path = import.strip_prefix("../")?;
    let plain = path.split('/').all(|part| !part.is_empty() && !part.starts_with('.'));
    (plain && !path.contains('\\')).then_some(path)
}

/// What is wrong with the imports of a scene, as a sentence.
pub fn wrong_import(name: Option<&str>) -> Option<String> {
    let Some(name) = name else {
        return Some("A scene cannot use `import()`. Import what it needs at the top.".into());
    };
    let picture = || media_path(name).is_some_and(|path| picture_type(path).is_some());
    if KNOWN.contains(&name)
        || picture()
        || data::rows_import(name).is_some()
        || part_import(name).is_some()
    {
        return None;
    }
    Some(format!(
        "A scene cannot import `{name}`. It can import `react`, `@motion`, `@kit`, `@chart`, pictures \
         from `../media/` (png, jpg, webp, gif or svg), rows from `../data/` (csv or json) and drawings \
         of the clip from `../parts/` (without an ending)."
    ))
}

/// Read a picture of a clip whose folder is `folder` in the project at `root`.
pub fn read_picture(root: &Path, folder: &Path, path: &str) -> Result<Vec<u8>, String> {
    let file = folder.join(path);
    let missing = || format!("There is no picture `{path}` in the clip's folder.");
    if !inside(root, &file) {
        return Err(missing());
    }
    let size = std::fs::metadata(&file).map_err(|_| missing())?.len();
    if size > LARGEST {
        return Err(format!("`{path}` is larger than 32 MB, the most a picture can be."));
    }
    std::fs::read(&file).map_err(|_| missing())
}

/// The scene as the renderer takes it, or why it cannot be drawn.
pub fn ready(
    contents: &Contents,
    scene: &Scene,
    style: &Style,
    root: &Path,
    folder: &Path,
) -> Result<Drawn, String> {
    let named = |why: String| format!("The scene `{}` cannot be drawn. {why}", scene.id);
    let source = contents.files.get(&code_file(&scene.id));
    let source = source.ok_or_else(|| named("It has no code yet.".into()))?;
    let compiled = code::compile(&scene.id, source).map_err(named)?;
    let mut images = BTreeMap::new();
    for import in &compiled.imports {
        let name = import.from.as_deref();
        if let Some(wrong) = wrong_import(name) {
            return Err(named(wrong));
        }
        if let Some((name, path)) = name.and_then(|name| Some((name, media_path(name)?))) {
            let bytes = read_picture(root, folder, path).map_err(named)?;
            images.insert(name.to_string(), bytes);
        }
    }
    let imports: Vec<_> = compiled.imports.iter().filter_map(|i| i.from.as_deref()).collect();
    let mut modules =
        data::modules(source, &imports, &contents.files, root, folder).map_err(named)?;
    modules.insert(MODULE.to_string(), style.module());
    let empty = timeline::empty();
    let timeline = contents.timelines.get(&scene.id).unwrap_or(&empty);
    Ok(Drawn {
        code: compiled.code,
        timeline: timeline::write(timeline).map_err(|e| named(format!("Its timeline {e}.")))?,
        width: contents.clip.size.width,
        height: contents.clip.size.height,
        length: clip_model::millis(scene.seconds) as f64 / 1000.0,
        modules,
        images,
        fonts: style.faces().to_vec(),
        films: Vec::new(),
        kit: timeline::added(),
        background: Some(style.paper().to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lets_a_scene_import_what_can_be_drawn() {
        for good in [
            "react",
            "@motion",
            "@kit",
            "@chart",
            "../data/days.csv",
            "../media/a b.png",
            "../parts/loaf",
            "../media/people/Ada.JPG",
        ] {
            assert_eq!(wrong_import(Some(good)), None, "{good}");
        }
        for bad in [
            "three",
            "./other",
            "../media/clip.mp4",
            "../media/../../x.png",
            "../media/.a.png",
            "../data/a.txt",
            "../parts/loaf.tsx",
        ] {
            assert!(wrong_import(Some(bad)).is_some(), "{bad}");
        }
        assert!(wrong_import(None).is_some());
    }
}
