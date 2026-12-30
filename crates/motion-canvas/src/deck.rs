//! A deck as an animatic: a clip with a scene for each slide, its picture in it and its speaker notes as
//! the narration. The deck's own canvas draws the pictures. The rest is read from the deck's folder:
//! `deck.json` with the order, `slides/<id>.html` and `notes/<id>.md`.

use std::collections::BTreeSet;
use std::fs::File;
use std::io::{ErrorKind, Write as _};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use canvas_engine::embed::{EmbedRef, EmbedView};
use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Engine, ToolError, ToolOutput, ToolSpec, doc_key};
use canvas_motion::{FontFace, Renderer, Scene as Drawn};
use clip_model::{Clip, Extra, MANIFEST, Scene, code_file};
use serde_json::{Value, json};

use crate::live::Contents;
use crate::module::{KIND, MotionModule, clip_path, name_problem};
use crate::presence::Work;
use crate::script::{say, seconds_to_say};
use crate::slide_title;
use crate::store::inside;
use crate::tools::{blocking, err, find_folders, fresh_id};

/// The file that makes a folder a deck.
const DECK: &str = "deck.json";
/// What the engine calls the canvas of decks.
const DECKS: &str = "deck";
/// How long a slide is up when nobody speaks, and at the least, in seconds.
const SILENT: f64 = 5.0;
const SHORTEST: f64 = 4.0;
/// The most slides of one clip. A deck of more is not a clip.
const MOST: usize = 100;
/// The pictures have this many pixels for one of the frame, so that a camera can go closer and a 4K
/// video is sharp.
const SHARP: f32 = 2.0;
/// The most characters of a scene's name.
const NAME: usize = 60;

pub fn specs() -> Vec<ToolSpec> {
    vec![ToolSpec::new(
        "import_deck",
        "Make a clip from a deck of deck-canvas, as an animatic to build on: a scene for each slide with its picture, named after its title, and the speaker notes as narration. The deck stays as it is, and the clip does not follow it afterwards. The deck canvas has to be installed to draw the pictures. Without it, the scenes are cards with the notes.",
        json!({
            "type": "object",
            "properties": {
                "deck": { "type": "string", "description": "The deck's folder, relative to the project, such as `decks/review.deck`." },
                "path": { "type": "string", "description": "The folder of the new clip. One in `clips/` named after the deck when missing." }
            },
            "required": ["deck"]
        }),
    )]
}

/// A slide as the clip needs it.
struct Slide {
    id: String,
    title: String,
    notes: String,
    hidden: bool,
}

struct Deck {
    title: String,
    slides: Vec<Slide>,
}

impl MotionModule {
    pub(crate) async fn import_deck(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let (path, notes) = self
            .clip_of_deck(engine, arg_str(args, "deck")?, arg_opt_str(args, "path"), None)
            .await?;
        let mut out = self.opened(engine, &path).await?.structured.unwrap_or_default();
        if !notes.is_empty() {
            out["notes"] = json!(notes);
        }
        Ok(ToolOutput::json(out))
    }

    /// Make the clip, and say where it is and what of the deck is not in it.
    pub(crate) async fn clip_of_deck(
        &self,
        engine: &Arc<Engine>,
        deck: &str,
        path: Option<&str>,
        over: Option<(String, Contents)>,
    ) -> Result<(String, Vec<String>), ToolError> {
        let src = deck_path(deck)?;
        let (root, at) = (self.root.clone(), src.clone());
        let deck = blocking(move || read(&root, &at)).await?.map_err(ToolError::new)?;
        // An empty clip keeps the title that it was given.
        let title = over.as_ref().map_or(&deck.title, |(_, was)| &was.clip.title).clone();
        let path = match (path, &over) {
            (_, Some((path, _))) => path.clone(),
            (Some(path), None) => clip_path(path)?,
            (None, None) => {
                let (root, title) = (self.root.clone(), deck.title.clone());
                let taken = move |id: &str| root.join("clips").join(id).exists();
                format!("clips/{}", blocking(move || fresh_id(&title, taken)).await?)
            }
        };
        // The pictures take a while, so what would fail afterwards fails now.
        if let Some(problem) = name_problem(&self.root, &path) {
            return err(problem);
        }
        if over.is_none() && self.root.join(&path).join(MANIFEST).exists() {
            return err(format!("There is a clip at `{path}` already. Choose another folder."));
        }

        let mut clip = Clip::new(&title);
        match &over {
            // The pictures are drawn in its size and its brand.
            Some((_, was)) => (clip.kit, clip.size) = (was.clip.kit.clone(), was.clip.size.clone()),
            None => {
                let kits = self.kits.clone();
                clip.kit = blocking(move || kits.default_id()).await?;
            }
        }
        for slide in &deck.slides {
            let taken = |id: &str| clip.scene(id).is_some();
            let scene = Scene {
                id: fresh_id(&slide.title, taken),
                name: short(&slide.title),
                seconds: match slide.notes.is_empty() {
                    true => SILENT,
                    // In halves of a second, with a breath before the next slide.
                    false => (seconds_to_say(&slide.notes) * 2.0).ceil() / 2.0 + 0.5,
                }
                .max(SHORTEST),
                words: slide.title.clone(),
                picture: format!("The slide `{}` of `{src}`", slide.id),
                hidden: slide.hidden,
                extra: Extra::new(),
            };
            clip.scenes.push(scene);
        }
        for scene in &clip.scenes {
            for file in [picture_file(&scene.id), code_file(&scene.id)] {
                if self.root.join(&path).join(&file).exists() {
                    return err(format!(
                        "The import would write over `{path}/{file}`. Choose another folder."
                    ));
                }
            }
        }

        let (width, height) = (f64::from(clip.size.width), f64::from(clip.size.height));
        let mut views = Vec::new();
        for slide in &deck.slides {
            let slide =
                EmbedRef { kind: DECKS.into(), src: src.clone(), view: Some(slide.id.clone()) };
            views.push(engine.embed(&slide, width, height).await);
        }
        let (style, _) = self.style(&clip).await?;
        let texts: String = views.iter().map(|view| view.svg.as_str()).collect();
        let style = blocking(move || style.writing(&texts)).await?;
        let (renderer, faces) = (self.renderer.clone(), style.faces().to_vec());
        let size = (clip.size.width, clip.size.height);
        let drawn = blocking(move || draw_all(&views, &faces, size, &renderer)).await?;
        let mut notes = Vec::new();
        let problems = drawn.iter().filter_map(|drawn| drawn.as_ref().err());
        let without = problems.clone().count();
        if let Some(why) = problems.into_iter().next() {
            let which = match without == deck.slides.len() {
                true => "The slides have no pictures".to_string(),
                false => format!("{without} of the {} slides have no picture", drawn.len()),
            };
            notes.push(format!("{which}, only cards: {}.", why.trim_end_matches('.')));
        }
        let missing: BTreeSet<&String> =
            drawn.iter().flatten().flat_map(|picture| &picture.missing).collect();
        if !missing.is_empty() {
            let names: Vec<_> = missing.into_iter().map(String::as_str).collect();
            notes.push(format!(
                "The deck did not give its fonts along, so another stands in for {}.",
                names.join(", ")
            ));
        }

        let (root, folder) = (self.root.clone(), self.root.join(&path));
        if !inside(&root, &folder.join("media")) {
            return err(format!("`{path}` leads outside the project."));
        }
        let ids: Vec<_> = clip.scenes.iter().map(|scene| scene.id.clone()).collect();
        let pictures: Vec<_> = ids.iter().cloned().zip(drawn).collect();
        // Before the clip is there, so that no empty one stays behind when the disk is full.
        let at = folder.clone();
        let saved = blocking(move || save(&at, pictures)).await?.map_err(ToolError::new)?;
        let new = json!({ "path": path, "title": title });
        // It makes the folder and opens the clip as any new one.
        if let Err(why) = self.make_clip(engine, &new, over.map(|(_, was)| was)).await {
            blocking(move || take_back(&folder, &saved)).await?;
            return Err(why);
        }
        let make = move |to: &mut Contents| {
            to.clip.scenes = clip.scenes;
            for id in saved {
                to.files.insert(code_file(&id), code(&id));
            }
            for (id, slide) in ids.iter().zip(&deck.slides) {
                say(to, id, &slide.notes);
            }
            Ok(Value::Null)
        };
        self.edit(engine, &path, |_| Work::on_clip("Importing a deck"), make).await?;
        // The clip begins here, and not with an empty one to go back to.
        if let Some(live) = engine.docs.get(&doc_key(KIND, &path))
            && let Some(history) = self.store.history(live.doc())
        {
            history.forget();
        }
        Ok((path, notes))
    }
}

/// The plain name of a deck's folder in the project. The file in it is as good a name.
fn deck_path(given: &str) -> Result<String, ToolError> {
    clip_path(given.strip_suffix(DECK).unwrap_or(given)).map_err(|_| {
        ToolError::new(format!(
            "`{given}` must be the folder of a deck in the project, such as `decks/review.deck`."
        ))
    })
}

fn read_json(root: &Path, file: &Path) -> Option<Value> {
    inside(root, file).then(|| serde_json::from_slice(&std::fs::read(file).ok()?).ok())?
}

/// The name of the deck in a folder, or nothing when there is none.
fn title(deck: &Value, path: &str) -> String {
    let title = deck["title"].as_str().map(plain).filter(|title| !title.is_empty());
    let folder = path.rsplit('/').next().unwrap_or_default();
    title.unwrap_or_else(|| folder.strip_suffix(".deck").unwrap_or(folder).into())
}

/// The title on a slide. Decks from before deck-canvas kept slides as HTML have them as JSON, and that
/// canvas leaves such a file alone where there is an HTML file too.
fn title_on(root: &Path, slides: &Path, id: &str) -> Option<String> {
    let html = slides.join(format!("{id}.html"));
    if html.exists() {
        let bytes = Some(&html).filter(|html| inside(root, html)).map(std::fs::read)?.ok()?;
        return slide_title::read(&String::from_utf8_lossy(&bytes));
    }
    let slide = read_json(root, &slides.join(format!("{id}.json")))?;
    let mut elements = slide["elements"].as_array()?.iter();
    let title = elements.find(|element| element["zone"] == "title")?;
    title["text"].as_str().map(plain).filter(|title| !title.is_empty())
}

/// Whether a slide from before then says itself that it is skipped.
fn hidden_before(root: &Path, slides: &Path, id: &str) -> bool {
    !slides.join(format!("{id}.html")).exists()
        && read_json(root, &slides.join(format!("{id}.json")))
            .is_some_and(|slide| slide["hidden"] == true)
}

fn read(root: &Path, path: &str) -> Result<Deck, String> {
    let folder = root.join(path);
    if !folder.join(DECK).is_file() {
        return Err(format!("There is no deck at `{path}`."));
    }
    let deck = read_json(root, &folder.join(DECK))
        .ok_or_else(|| format!("The deck at `{path}` cannot be read."))?;
    // The id is also the name of a file.
    let named =
        |id: &&str| !id.is_empty() && !id.starts_with('.') && !id.contains(['/', '\\', ':']);
    let ids = deck["slides"].as_array().into_iter().flatten().filter_map(Value::as_str);
    let ids: Vec<&str> = ids.filter(named).collect();
    if ids.is_empty() {
        return Err(format!("The deck at `{path}` has no slides."));
    }
    if ids.len() > MOST {
        return Err(format!(
            "The deck at `{path}` has {} slides, and a clip can be made of {MOST} at the most.",
            ids.len()
        ));
    }
    let skipped = deck["skipped"].as_array().into_iter().flatten().filter_map(Value::as_str);
    let skipped: BTreeSet<&str> = skipped.collect();
    let slides = ids.iter().enumerate().map(|(at, id)| {
        let notes = folder.join("notes").join(format!("{id}.md"));
        let notes = Some(notes).filter(|file| inside(root, file));
        let notes = notes.and_then(|file| std::fs::read_to_string(file).ok()).unwrap_or_default();
        Slide {
            id: id.to_string(),
            title: title_on(root, &folder.join("slides"), id)
                .unwrap_or_else(|| format!("Slide {}", at + 1)),
            notes: spoken(&notes),
            hidden: skipped.contains(id) || hidden_before(root, &folder.join("slides"), id),
        }
    });
    Ok(Deck { title: title(&deck, path), slides: slides.collect() })
}

/// The decks in the project, for the page.
pub(crate) fn list(root: &Path) -> Value {
    let is_deck = |path: &str| {
        let file = root.join(path).join(DECK);
        file.is_file() && inside(root, &file)
    };
    let decks = find_folders(root, is_deck).into_iter().filter_map(|path| {
        let deck = read_json(root, &root.join(&path).join(DECK))?;
        let slides = deck["slides"].as_array()?.len();
        Some(json!({ "path": path, "title": title(&deck, &path), "slides": slides }))
    });
    json!({ "decks": decks.collect::<Vec<_>>() })
}

/// Words on a slide without the signs that style them, in one line.
fn plain(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        // Of a link, its words.
        if c == '['
            && let Some((words, after)) = rest[1..].split_once("](")
            && !words.contains(['[', ']'])
            && let Some((_, after)) = after.split_once(')')
        {
            out.push_str(&plain(words));
            rest = after;
            continue;
        }
        match c {
            '*' | '\u{2060}' => {}
            c if c.is_whitespace() || c.is_control() => {
                if !out.is_empty() && !out.ends_with(' ') {
                    out.push(' ');
                }
            }
            c => out.push(c),
        }
        rest = &rest[c.len_utf8()..];
    }
    out.trim_end().into()
}

/// Notes as they are said: without the signs of lists, headings and bold words.
fn spoken(notes: &str) -> String {
    let line = |line: &str| {
        let line = line.trim();
        let line = line.trim_start_matches('#').trim_start_matches('>').trim_start();
        let line =
            ["- ", "* ", "+ "].iter().find_map(|sign| line.strip_prefix(sign)).unwrap_or(line);
        plain(line)
    };
    notes.lines().map(line).collect::<Vec<_>>().join("\n").trim().into()
}

fn short(title: &str) -> String {
    if title.chars().count() <= NAME {
        return title.into();
    }
    let start: String = title.chars().take(NAME).collect();
    // At a word, where there is one.
    let words = start.rsplit_once(' ').map_or(&*start, |(words, _)| words);
    format!("{}…", words.trim_end_matches([',', ':', ';']))
}

fn picture_file(scene: &str) -> String {
    format!("media/{scene}.png")
}

/// The code of a scene that shows its slide.
fn code(scene: &str) -> String {
    format!(
        "import slide from '../{}';\n\nexport default function Slide() {{\n  return <image data-dc-id=\"slide\" href={{slide}} width={{1920}} height={{1080}} />;\n}}\n",
        picture_file(scene)
    )
}

/// The picture of a slide.
struct Picture {
    png: Vec<u8>,
    /// The fonts it asks for that nobody has.
    missing: Vec<String>,
}

/// Draw the slides, several at a time and in their order.
fn draw_all(
    views: &[EmbedView],
    faces: &[FontFace],
    size: (u32, u32),
    renderer: &Renderer,
) -> Vec<Result<Picture, String>> {
    let next = AtomicUsize::new(0);
    let done = Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..renderer.workers.clamp(1, 8).min(views.len()) {
            scope.spawn(|| {
                loop {
                    let at = next.fetch_add(1, Ordering::Relaxed);
                    let Some(view) = views.get(at) else { return };
                    let picture = draw(view, faces, size, renderer);
                    done.lock().unwrap().push((at, picture));
                }
            });
        }
    });
    let mut done = done.into_inner().unwrap();
    done.sort_by_key(|(at, _)| *at);
    done.into_iter().map(|(_, picture)| picture).collect()
}

fn draw(
    view: &EmbedView,
    faces: &[FontFace],
    (width, height): (u32, u32),
    renderer: &Renderer,
) -> Result<Picture, String> {
    if let Some(why) = &view.problem {
        return Err(why.clone());
    }
    let own = font_faces(&view.svg);
    let has = |family: &String| {
        let family = family.to_lowercase();
        own.iter().chain(faces).any(|face| face.family.to_lowercase() == family)
    };
    let missing = families(&view.svg).into_iter().filter(|family| !has(family)).collect();
    let code = format!(
        "import {{ jsx }} from 'react/jsx-runtime';\nimport slide from 'slide.svg';\nexport default () => jsx('image', {{ href: slide, width: {width}, height: {height} }});\n"
    );
    let scene = Drawn {
        code,
        width,
        height,
        images: [("slide.svg".to_string(), view.svg.clone().into_bytes())].into(),
        fonts: own.into_iter().chain(faces.iter().cloned()).collect(),
        background: Some("#ffffff".into()),
        ..Drawn::default()
    };
    let (png, notes) = renderer.still(&scene, 30, 0, SHARP).map_err(|e| e.to_string())?;
    match notes.missing.iter().find(|why| why.contains("cannot be drawn")) {
        Some(_) => Err("The picture that the deck canvas gave cannot be read.".into()),
        None => Ok(Picture { png, missing }),
    }
}

/// The fonts that a drawing brings along in `@font-face` rules, which only a browser reads.
fn font_faces(svg: &str) -> Vec<FontFace> {
    let rules = svg.split("@font-face").skip(1);
    let read = |rule: &str| {
        let rule = rule.split_once('{')?.1.split_once('}')?.0;
        let value = |name: &str| {
            let after = rule.split_once(name)?.1.trim_start().strip_prefix(':')?;
            Some(unquoted(after.split(';').next()?))
        };
        let data = rule.split_once("base64,")?.1;
        let data = data.split([')', '"', '\'', '&']).next()?;
        let weights = value("font-weight").unwrap_or_default();
        let mut weights = weights.split_whitespace().filter_map(|weight| match weight {
            "normal" => Some(400),
            "bold" => Some(700),
            weight => weight.parse().ok(),
        });
        let lightest = weights.next().unwrap_or(400);
        Some(FontFace {
            family: value("font-family")?,
            weight: (lightest, weights.next().unwrap_or(lightest)),
            italic: value("font-style").is_some_and(|style| style != "normal"),
            data: STANDARD.decode(data.trim()).ok()?,
        })
    };
    rules.filter_map(read).collect()
}

/// The fonts that the words of a drawing name first.
fn families(svg: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for (at, name) in svg.match_indices("font-family") {
        let after = svg[at + name.len()..].trim_start();
        let Some(value) = after.strip_prefix(['=', ':']) else { continue };
        let value = value.trim_start().trim_start_matches(['"', '\'']);
        let value = value.replace("&quot;", "\"").replace("&apos;", "'");
        let first = value.trim_start_matches(['"', '\'']);
        let first = first.split(['"', '\'', ',', ';', '<', '}']).next().unwrap_or_default().trim();
        let generic = ["sans-serif", "serif", "monospace", "system-ui", "inherit", ""];
        if !generic.contains(&first) && !found.iter().any(|one| one == first) {
            found.push(first.into());
        }
    }
    found
}

fn unquoted(value: &str) -> String {
    let value = value.replace("&quot;", "\"").replace("&apos;", "'");
    value.trim().trim_matches(['"', '\'']).into()
}

/// Write the pictures into the clip's folder, and say which scenes have one.
fn save(
    folder: &Path,
    pictures: Vec<(String, Result<Picture, String>)>,
) -> Result<Vec<String>, String> {
    let failed = |e: std::io::Error| format!("The pictures of the slides could not be saved: {e}.");
    std::fs::create_dir_all(folder.join("media")).map_err(failed)?;
    let mut saved = Vec::new();
    for (scene, picture) in pictures {
        if let Ok(picture) = picture {
            // Another import can have taken the folder meanwhile, and what is there is not ours.
            let made = File::create_new(folder.join(picture_file(&scene)));
            let written = made.and_then(|mut file| {
                saved.push(scene.clone());
                file.write_all(&picture.png)
            });
            if let Err(e) = written {
                take_back(folder, &saved);
                return Err(match e.kind() {
                    ErrorKind::AlreadyExists => format!(
                        "There is another `{}` in the clip's folder since the import began. Import the deck again.",
                        picture_file(&scene)
                    ),
                    _ => failed(e),
                });
            }
        }
    }
    Ok(saved)
}

/// Remove the pictures of an import that failed, and the folders when nothing else is in them.
fn take_back(folder: &Path, saved: &[String]) {
    for scene in saved {
        let _ = std::fs::remove_file(folder.join(picture_file(scene)));
    }
    let _ = std::fs::remove_dir(folder.join("media"));
    let _ = std::fs::remove_dir(folder);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_words_without_their_signs() {
        assert_eq!(
            plain("**Fifteen** days\n[to wait](https://a.example/b)"),
            "Fifteen days to wait"
        );
        assert_eq!(plain("a [b] (c) *\u{2060}* "), "a [b] (c)");
        let notes = "# Opening\n\n- **Say** hello\n- Wait\n\n> A quote\n";
        assert_eq!(spoken(notes), "Opening\n\nSay hello\nWait\n\nA quote");
        let long =
            "The number of days that a new colleague waits for access, by month and by office";
        assert_eq!(short(long), "The number of days that a new colleague waits for access…");
    }

    #[test]
    fn an_import_that_fails_takes_back_only_its_own() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("review");
        let one = |scene: &str| {
            (scene.to_string(), Ok(Picture { png: b"new".to_vec(), missing: Vec::new() }))
        };
        assert_eq!(save(&folder, vec![one("b")]).unwrap(), ["b"]);
        let failed = save(&folder, vec![one("a"), one("b")]).unwrap_err();
        assert!(failed.contains("media/b.png"), "{failed}");
        assert!(!folder.join("media/a.png").exists() && folder.join("media/b.png").exists());
        take_back(&folder, &["b".into()]);
        assert!(!folder.exists());
    }

    #[test]
    fn finds_the_fonts_of_a_drawing() {
        let svg = r#"<svg><style>@font-face{font-family:"Inter";font-weight:100 900;src:url(data:font/woff2;base64,QUJD) format("woff2")}
            @font-face { font-family: 'Lora'; font-style: italic; font-weight: bold; src: url("data:font/woff2;base64,QUI=") }</style>
            <text font-family="Inter, sans-serif">a</text><text style="font-family: &quot;IBM Plex Sans&quot;, serif">b</text><text font-family="sans-serif">c</text></svg>"#;
        let faces = font_faces(svg);
        let read: Vec<_> =
            faces.iter().map(|f| (&*f.family, f.weight, f.italic, &*f.data)).collect();
        assert_eq!(
            read,
            [("Inter", (100, 900), false, &b"ABC"[..]), ("Lora", (700, 700), true, &b"AB"[..])]
        );
        assert_eq!(families(svg), ["Inter", "Lora", "IBM Plex Sans"]);
    }
}
