//! Drawings that several scenes of a clip share: `parts/<name>.tsx`, which a scene imports as
//! `../parts/<name>`. A part has no elements of its own on the canvas: what a scene draws with it is moved and
//! picked by the element around it there.

use std::sync::Arc;

use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec};
use clip_model::{code_file, is_plain_id, part_file};
use serde_json::{Value, json};

use crate::code;
use crate::data::Files;
use crate::edits::changed_source;
use crate::live::Contents;
use crate::module::{MotionModule, clip_path};
use crate::presence::Work;
use crate::style::MODULE;
use crate::text::version;
use crate::tools::{err, path_schema};

/// A part as a scene imports it.
const PARTS: &str = "../parts/";

/// What a part may import. A picture or a row is for the scene to hand on.
const KNOWN: [&str; 4] = ["react", "react/jsx-runtime", "@motion", MODULE];

/// The name of a part that a scene imports.
pub fn part_import(import: &str) -> Option<&str> {
    import.strip_prefix(PARTS).filter(|name| is_plain_id(name))
}

/// The names of the parts that the code of a scene imports. None for code that does not compile.
pub fn parts_of(source: &str) -> Vec<String> {
    if !source.contains(PARTS) {
        return Vec::new();
    }
    let Ok(compiled) = code::compile("scene", source) else { return Vec::new() };
    let imports = compiled.imports.iter().filter_map(|import| import.from.as_deref());
    imports.filter_map(part_import).map(String::from).collect()
}

/// The scenes that import a part.
pub fn users(contents: &Contents, part: &str) -> Vec<String> {
    let uses = |id: &str| {
        let source = contents.files.get(&code_file(id));
        source.is_some_and(|source| parts_of(source).iter().any(|name| name == part))
    };
    let ids = contents.clip.scenes.iter().map(|scene| scene.id.clone());
    ids.filter(|id| uses(id)).collect()
}

/// The code of a part as a module for the scenes that import it, or why it cannot be one.
pub fn module(name: &str, source: &str) -> Result<String, String> {
    let named = |why: String| format!("The part `{name}` cannot be drawn. {why}");
    let compiled = code::compile_part(name, source).map_err(named)?;
    if !compiled.exports.iter().any(|name| name == "default") {
        return Err(named("It has no default export. Export the component that draws it.".into()));
    }
    let wrong = compiled
        .imports
        .iter()
        .find(|import| !import.from.as_deref().is_some_and(|from| KNOWN.contains(&from)));
    if let Some(import) = wrong {
        return Err(named(format!(
            "Line {}: a part can import only `react`, `@motion` and `@kit`. Give it anything else as a prop.",
            import.line
        )));
    }
    Ok(compiled.code)
}

/// The module of a part that a scene imports.
pub fn imported(import: &str, files: &Files) -> Option<Result<String, String>> {
    let name = part_import(import)?;
    Some(match files.get(&part_file(name)) {
        Some(source) => module(name, source),
        None => Err(format!("There is no part `{name}` in the clip. Make it with write_part.")),
    })
}

pub fn specs() -> Vec<ToolSpec> {
    vec![ToolSpec::new(
        "write_part",
        "Draw something once that several scenes show, such as a loaf or a clock. A scene has it with `import Loaf from '../parts/loaf'`, and every scene that uses it changes with it. Give `source`, or `edits` to a part that is there. The default export takes props and draws SVG around its own middle, with colors from `@kit`. It has no words and no `data-dc-id`: in the scene, put it into a `<g>` with one to move it. The file is `parts/<part>.tsx` in the clip's folder.",
        json!({
            "type": "object",
            "properties": {
                "path": path_schema(),
                "part": { "type": "string", "description": "Its name, in lowercase letters, digits and hyphens." },
                "source": { "type": "string" },
                "edits": {
                    "type": "array",
                    "description": "Pieces of the code to replace. `old` has to be there exactly once.",
                    "items": {
                        "type": "object",
                        "properties": { "old": { "type": "string" }, "new": { "type": "string" } },
                        "required": ["old", "new"]
                    }
                }
            },
            "required": ["path", "part"]
        }),
    )]
}

impl MotionModule {
    pub(crate) async fn write_part(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let path = clip_path(arg_str(args, "path")?)?;
        let part = arg_str(args, "part")?.to_string();
        if !is_plain_id(&part) {
            return err(format!(
                "`{part}` cannot be the name of a part. Use lowercase letters, digits and hyphens, such as `loaf`."
            ));
        }
        let args = args.clone();
        let make = move |to: &mut Contents| {
            let file = part_file(&part);
            let now = to.files.get(&file);
            if now.is_none() && arg_opt_str(&args, "source").is_none() {
                return err(format!("There is no part `{part}` yet, so give its `source`."));
            }
            let Some(source) =
                changed_source(&args, &part, || Ok(now.cloned().unwrap_or_default()))?
            else {
                return err("Give the part's `source`, or `edits` to it.");
            };
            module(&part, &source)
                .map_err(|why| ToolError::new(format!("Nothing was written. {why}")))?;
            let out =
                json!({ "part": part, "version": version(&source), "usedIn": users(to, &part) });
            to.files.insert(file, source);
            Ok(out)
        };
        let work = |_: &clip_model::Clip| Work::on_clip("Drawing");
        Ok(ToolOutput::json(self.edit(engine, &path, work, make).await?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOAF: &str = "import { chart } from '@kit';\nexport default function Loaf({ x }) {\n  return <g data-dc-id=\"no\"><circle cx={x} r={5} fill={chart[1]} /></g>;\n}\n";

    #[test]
    fn a_part_is_a_module_without_elements_of_its_own() {
        let code = module("loaf", LOAF).unwrap();
        assert!(code.contains("@kit") && !code.contains("data-dc-id"), "{code}");
        assert_eq!(part_import("../parts/loaf"), Some("loaf"));
        for bad in ["../parts/../x", "../parts/Loaf", "../parts/loaf.tsx", "./loaf"] {
            assert_eq!(part_import(bad), None, "{bad}");
        }
        assert_eq!(parts_of("import A from '../parts/a-b';\nexport default () => <A />;"), ["a-b"]);
    }

    #[test]
    fn says_what_a_part_cannot_do() {
        for (code, says) in [
            ("export const a = 1;", "no default export"),
            ("import B from '../parts/b';\nexport default () => <B />;", "can import only"),
            ("export default (", "cannot be drawn"),
        ] {
            let why = module("a", code).unwrap_err();
            assert!(why.contains(says), "{why}");
        }
        assert!(imported("../parts/gone", &Files::new()).unwrap().is_err());
        assert!(imported("../data/a.csv", &Files::new()).is_none());
    }
}
