//! Files of every format, made by Claude's tool from a small clip.

mod support;

use std::path::PathBuf;

use serde_json::{Value, json};
use support::Project;

/// Two scenes of 0.4 and 0.6 seconds. The first leaves its background open, and the second fills it.
async fn project() -> Project {
    let project = Project::drawing_with(Some(support::program()));
    let open = "<circle cx={500} cy={500} r={200} fill=\"#aa3300\" />";
    let full = "<rect width={1920} height={1080} fill=\"#003366\" />";
    for (scene, draws) in [("title", open), ("chart", full)] {
        let source = format!("export default () => {draws};");
        let args = json!({ "path": "c", "scene": scene, "source": source });
        assert!(project.call("write_scene", args).await.0);
    }
    let short = json!({ "path": "c", "change": [
        { "id": "title", "seconds": 0.4 }, { "id": "chart", "seconds": 0.6 } ] });
    assert!(project.call("edit_clip", short).await.0);
    project
}

async fn export(project: &Project, mut order: Value) -> (bool, Value) {
    order["path"] = json!("c");
    order["height"] = json!(360);
    project.call("export", order).await
}

/// What the check said, without the colors of these scenes, which no kit has.
fn told(said: &Value) -> Vec<Value> {
    let part = |name: &str| said["check"][name].as_array().cloned().unwrap_or_default();
    let findings =
        part("findings").into_iter().filter(|it| it["kind"] != "color" && it["kind"] != "still");
    part("problems").into_iter().chain(findings).collect()
}

fn bytes(project: &Project, said: &Value) -> Vec<u8> {
    std::fs::read(project.root().join(said["file"].as_str().unwrap())).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn exports_each_kind_of_video() {
    let project = project().await;
    if canvas_motion::Ffmpeg::find().is_none() {
        return eprintln!("There is no ffmpeg here, so no video was written.");
    }
    for (format, start) in
        [("gif", &b"GIF89a"[..]), ("webm", b"\x1a\x45\xdf\xa3"), ("mov", b"\0\0\0\x14ftypqt")]
    {
        let (ok, said) = export(&project, json!({ "format": format })).await;
        assert!(ok, "{said}");
        assert_eq!(said["file"], format!("c/build/onboarding.{format}"));
        assert_eq!((&said["width"], &said["height"]), (&json!(640), &json!(360)));
        assert_eq!(said["frames"], if format == "gif" { 20 } else { 30 });
        assert!(bytes(&project, &said).starts_with(start), "{format}");
    }
    let clear = json!({ "format": "mov", "clear": true });
    let (ok, said) = export(&project, clear).await;
    assert!(ok, "{said}");
    let notes = said["notes"].to_string();
    assert!(notes.contains("Chart") && !notes.contains("Title"), "{notes}");
}

#[tokio::test(flavor = "multi_thread")]
async fn exports_pictures_and_parts_without_ffmpeg() {
    let project = project().await;
    // From 0.3 to 0.5 seconds are three frames of one scene and three of the next.
    let part = json!({ "format": "frames", "from": 0.3, "to": 0.5, "clear": true });
    let (ok, said) = export(&project, part).await;
    assert!(ok, "{said}");
    assert_eq!(
        (&said["file"], &said["frames"], &said["seconds"]),
        (&json!("c/build/onboarding-0.3s-0.5s-frames"), &json!(6), &json!(0.2))
    );
    let folder = project.root().join(said["file"].as_str().unwrap());
    let corner = |file: PathBuf| {
        let picture = tiny_skia::Pixmap::load_png(file).unwrap();
        assert_eq!((picture.width(), picture.height()), (640, 360));
        let pixel = picture.pixel(2, 2).unwrap();
        [pixel.red(), pixel.green(), pixel.blue(), pixel.alpha()]
    };
    assert_eq!(corner(folder.join("00003.png")), [0; 4]);
    assert_eq!(corner(folder.join("00004.png")), [0, 0x33, 0x66, 255]);
    assert!(!folder.join("00007.png").exists());

    // The same moment, counted along the clip and along its scene.
    let along = json!({ "format": "png", "at": 0.5 });
    let (ok, first) = export(&project, along).await;
    assert!(ok, "{first}");
    assert_eq!(first["file"], "c/build/onboarding-0.5s.png");
    let inside = json!({ "format": "png", "scene": "chart", "at": 0.1 });
    let (ok, second) = export(&project, inside).await;
    assert!(ok, "{second}");
    assert_eq!(second["file"], "c/build/onboarding-chart-0.1s.png");
    assert!(bytes(&project, &first) == bytes(&project, &second));

    for (order, why) in [
        (json!({ "clear": true }), "no clear background"),
        (json!({ "format": "gif", "fps": 60 }), "10, 20 or 25"),
        (json!({ "fps": 25 }), "30 or 60"),
        (json!({ "from": 0.5, "to": 0.4 }), "nothing to export between"),
        (json!({ "from": 7 }), "nothing to export between"),
        (json!({ "scene": "nowhere" }), "no scene `nowhere`"),
    ] {
        let (ok, said) = export(&project, order).await;
        assert!(!ok && said.as_str().unwrap().contains(why), "{said}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_scene_takes_over_from_the_one_before() {
    let project = project().await;
    let begins = |with: &str, seconds: f64| {
        let begins = json!({ "with": with, "seconds": seconds });
        json!({ "path": "c", "change": [{ "id": "chart", "begins": begins }] })
    };
    for (with, seconds) in [("spin", 0.4), ("fade", 0.0)] {
        assert!(!project.call("edit_clip", begins(with, seconds)).await.0, "{with}");
    }
    let sides = async |at: f64| {
        let (ok, said) = export(&project, json!({ "format": "png", "at": at })).await;
        assert!(ok, "{said}");
        let file = project.root().join(said["file"].as_str().unwrap());
        let picture = tiny_skia::Pixmap::load_png(file).unwrap();
        [2, 637].map(|x| {
            let pixel = picture.pixel(x, 2).unwrap();
            [pixel.red(), pixel.green(), pixel.blue()]
        })
    };
    let [before, _] = sides(0.3).await;
    let after = [0, 0x33, 0x66];
    assert_ne!(before, after);
    // Half of the time is half of the way.
    assert!(project.call("edit_clip", begins("wipe", 0.4)).await.0);
    assert_eq!(sides(0.6).await, [after, before]);
    assert!(project.call("edit_clip", begins("slide", 0.4)).await.0);
    assert_eq!(sides(0.6).await, [before, after]);
    let corner = json!({ "with": "circle", "seconds": 0.4, "x": 0, "y": 0 });
    let circle = json!({ "path": "c", "change": [{ "id": "chart", "begins": corner }] });
    assert!(project.call("edit_clip", circle).await.0);
    assert_eq!(sides(0.6).await, [after, before]);
    assert!(project.call("edit_clip", begins("fade", 0.4)).await.0);
    let [mixed, _] = sides(0.6).await;
    for i in 0..3 {
        let half = (f64::from(before[i]) + f64::from(after[i])) / 2.0;
        assert!((f64::from(mixed[i]) - half).abs() <= 1.5, "{mixed:?}");
    }
    assert_eq!(sides(0.85).await, [after; 2]);

    let (ok, said) = export(&project, json!({ "format": "lottie" })).await;
    assert!(ok && said["notes"].to_string().contains("begin with a cut here"), "{said}");
    // And a cut again.
    let cut = json!({ "path": "c", "change": [{ "id": "chart", "begins": null }] });
    assert!(project.call("edit_clip", cut).await.0);
    assert_eq!(sides(0.6).await, [after; 2]);

    // The one before is not in this export, so it can be one that is not drawn yet.
    let plan = json!({ "path": "c", "change": [{ "id": "chart", "begins": { "with": "fade", "seconds": 0.4 } }],
        "add": [{ "id": "idea", "name": "Idea", "seconds": 0.4, "after": "title" }] });
    assert!(project.call("edit_clip", plan).await.0);
    assert_eq!(sides(0.9).await, [after; 2]);
}

#[tokio::test(flavor = "multi_thread")]
async fn exports_an_edit_list_with_its_films() {
    let project = project().await;
    if canvas_motion::Ffmpeg::find().is_none() {
        return eprintln!("There is no ffmpeg here, so no video was written.");
    }
    let music = json!({ "path": "c", "add": [{ "kind": "music", "preset": "warm" }] });
    let (ok, said) = project.call("set_audio", music).await;
    assert!(ok, "{said}");
    // From the middle of the first scene to the middle of the second.
    let part = json!({ "format": "otio", "from": 0.2, "to": 0.7 });
    let (ok, said) = export(&project, part).await;
    assert!(ok, "{said}");
    assert_eq!(
        (&said["file"], &said["frames"]),
        (&json!("c/build/onboarding-0.2s-0.7s-edit"), &json!(15))
    );
    let folder = project.root().join(said["file"].as_str().unwrap());
    let mut names: Vec<_> = std::fs::read_dir(&folder)
        .unwrap()
        .map(|file| file.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(
        names,
        ["01-title.mov", "02-chart.mov", "onboarding-0.2s-0.7s-edit.otio", "sound.wav"]
    );
    let list = std::fs::read(folder.join(&names[2])).unwrap();
    let list: Value = serde_json::from_slice(&list).unwrap();
    let clips = |track: usize| {
        let clips = list["tracks"]["children"][track]["children"].as_array().unwrap().iter();
        let about = clips.map(|clip| {
            json!([
                clip["name"],
                clip["media_reference"]["target_url"],
                clip["source_range"]["duration"]["value"]
            ])
        });
        about.collect::<Vec<_>>()
    };
    assert_eq!(
        clips(0),
        [json!(["Title", "01-title.mov", 6.0]), json!(["Chart", "02-chart.mov", 9.0])]
    );
    assert_eq!(clips(1), [json!(["Sound", "sound.wav", 15.0])]);
    // 16-bit stereo at 48,000 samples a second.
    let sound = std::fs::metadata(folder.join("sound.wav")).unwrap().len();
    assert_eq!(sound, 44 + 24_000 * 4);

    // Made again without its sound. What somebody else put there stays.
    std::fs::write(folder.join("10-mine.mov"), "mine").unwrap();
    std::fs::write(folder.join("final.otio"), "mine").unwrap();
    let part = json!({ "format": "otio", "from": 0.2, "to": 0.7, "silent": true });
    let (ok, said) = export(&project, part).await;
    assert!(ok, "{said}");
    assert!(!folder.join("sound.wav").exists());
    assert!(folder.join("10-mine.mov").exists() && folder.join("final.otio").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn exports_a_lottie_file_or_says_why_not() {
    let project = project().await;
    let (ok, said) = project.call("export", json!({ "path": "c", "format": "lottie" })).await;
    assert!(ok, "{said}");
    assert_eq!((&said["file"], &said["frames"]), (&json!("c/build/onboarding.json"), &json!(30)));
    let file: Value = serde_json::from_slice(&bytes(&project, &said)).unwrap();
    // The circle, the box and what is behind each.
    assert_eq!((&file["op"], file["layers"].as_array().unwrap().len()), (&json!(30), 4));

    let blurred = "export default () => <g style={{ filter: 'blur(9px)' }}><circle r={90} /></g>;";
    let args = json!({ "path": "c", "scene": "chart", "source": blurred });
    let (ok, said) = project.call("write_scene", args).await;
    assert!(ok, "{said}");
    let (ok, said) = project.call("export", json!({ "path": "c", "format": "lottie" })).await;
    let said = said.as_str().unwrap();
    assert!(!ok && said.contains("“Chart” has a filter, such as blur at 0 s"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
async fn says_when_there_is_no_page_to_put_a_clip_in() {
    let project = project().await;
    let (ok, said) = project.call("export", json!({ "path": "c", "format": "html" })).await;
    assert!(!ok && said.as_str().unwrap().contains("no page to put the clip in"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
async fn exports_in_another_shape() {
    let project = project().await;
    let still = |more: Value| {
        let mut order = json!({ "format": "png", "scene": "chart", "at": 0.1, "shape": "9:16" });
        order.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        order
    };
    let read = |said: &Value| tiny_skia::Pixmap::decode_png(&bytes(&project, said)).unwrap();
    let at = |picture: &tiny_skia::Pixmap, x, y| {
        let pixel = picture.pixel(x, y).unwrap();
        [pixel.red(), pixel.green(), pixel.blue(), pixel.alpha()]
    };
    const BLUE: [u8; 4] = [0, 0x33, 0x66, 255];
    // All of the picture is in the middle, with the clip's background above and below it.
    let (ok, said) = export(&project, still(json!({}))).await;
    assert!(ok, "{said}");
    assert_eq!(said["file"], "c/build/onboarding-chart-9x16-0.1s.png");
    assert_eq!((&said["width"], &said["height"]), (&json!(360), &json!(640)));
    let picture = read(&said);
    assert_eq!((picture.width(), picture.height()), (360, 640));
    assert_eq!(at(&picture, 180, 320), BLUE);
    assert_ne!(at(&picture, 180, 40), BLUE);
    assert_eq!(at(&picture, 180, 40)[3], 255);
    // Or see-through.
    let (ok, said) = export(&project, still(json!({ "clear": true }))).await;
    assert!(ok, "{said}");
    assert_eq!(at(&read(&said), 180, 40), [0; 4]);
    let note = said["notes"][0].as_str().unwrap_or_default();
    assert!(note.contains("fills its whole frame, so nothing shows through"), "{said}");
    // Or it fills the frame.
    let (ok, said) = export(&project, still(json!({ "fill": true }))).await;
    assert!(ok, "{said}");
    let picture = read(&said);
    assert_eq!((at(&picture, 180, 2), at(&picture, 180, 637)), (BLUE, BLUE));

    // The shape that the clip has already is no other shape.
    let (ok, said) = export(&project, still(json!({ "shape": "16:9" }))).await;
    assert!(ok, "{said}");
    assert_eq!(said["file"], "c/build/onboarding-chart-0.1s.png");
    let (ok, said) = export(&project, still(json!({ "shape": "3:1" }))).await;
    assert!(!ok, "{said}");

    let (ok, said) =
        export(&project, json!({ "format": "lottie", "scene": "chart", "shape": "1:1" })).await;
    assert!(ok, "{said}");
    let film: Value = serde_json::from_slice(&bytes(&project, &said)).unwrap();
    assert_eq!(film["w"], film["h"]);

    if canvas_motion::Ffmpeg::find().is_some() {
        let (ok, said) = export(&project, json!({ "shape": "4:5", "fill": true })).await;
        assert!(ok, "{said}");
        assert_eq!((&said["width"], &said["height"]), (&json!(360), &json!(450)));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_export_says_what_the_check_found() {
    let project = project().await;
    let still = json!({ "format": "png", "scene": "title", "at": 0.1 });
    // Words that show for less time than they take to read.
    let source = "export default () => <text id=\"words\" y={500}>One two three four five six seven eight nine ten</text>;";
    let args = json!({ "path": "c", "scene": "title", "source": source });
    assert!(project.call("write_scene", args).await.0);
    let (ok, said) = export(&project, still).await;
    assert!(ok, "{said}");
    let found = said["check"]["findings"].as_array().unwrap();
    assert!(found.iter().any(|it| it["kind"] == "pace" && it["scene"] == "title"), "{said}");
    // The timeline it came with moves things that this scene does not have.
    assert!(!said["check"]["problems"].as_array().unwrap().is_empty(), "{said}");
    // Neither has the clip while that scene is hidden.
    let hide = |on: bool| json!({ "path": "c", "change": [{ "id": "title", "hidden": on }] });
    assert!(project.call("edit_clip", hide(true)).await.0);
    let (ok, said) = export(&project, json!({ "format": "frames" })).await;
    assert!(ok && told(&said).is_empty(), "{said}");
    assert!(project.call("edit_clip", hide(false)).await.0);
    // Another scene has nothing to do with that, and neither has a stretch without it.
    for order in
        [json!({ "scene": "chart" }), json!({ "from": 0.5, "to": 0.9 }), json!({ "at": 0.5 })]
    {
        let mut order = order;
        order["format"] = json!(if order["at"].is_null() { "frames" } else { "png" });
        let (ok, said) = export(&project, order).await;
        assert!(ok && told(&said).is_empty(), "{said}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_export_says_only_what_is_in_it() {
    let project = project().await;
    let rows = json!({ "path": "c", "file": "days.csv", "csv": "month,n\nMay,15" });
    let (ok, said) = project.call("bind_data", rows).await;
    assert!(ok, "{said}");
    let put = |path: &str, text: &str| {
        let file = project.root().join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    };
    put("c/script.md", "# Script\n\n## chart\n\nNow 98.\n");
    let cue = |text: &str| json!({ "version": 1, "cues": [{ "scene": "title", "at": 0.1, "until": 0.3, "text": text }] });
    for (language, text) in [("en", "It took 33 days"), ("fr", "En 34 jours")] {
        put(&format!("c/captions/{language}.json"), &cue(text).to_string());
    }
    let live = project.live().await;
    support::until(|| {
        let files = project.contents(live.doc()).files;
        files.contains_key("script.md") && files.contains_key("captions/fr.json")
    })
    .await;
    for (from, to, language, says) in [
        // The caption runs on into it, and the script is of the other scene.
        (0.2, 0.3, "en", vec!["33"]),
        (0.3, 0.4, "en", vec![]),
        (0.5, 0.6, "en", vec!["98"]),
        (0.0, 1.0, "en", vec!["33", "98"]),
        (0.0, 1.0, "fr", vec!["34", "98"]),
        (0.0, 1.0, "", vec!["98"]),
    ] {
        let mut order = json!({ "format": "frames", "from": from, "to": to });
        if !language.is_empty() {
            order["captions"] = json!("srt");
            order["language"] = json!(language);
        }
        let (ok, said) = export(&project, order).await;
        assert!(ok, "{said}");
        let found: Vec<_> =
            told(&said).iter().filter_map(|f| f["message"].as_str().map(String::from)).collect();
        assert_eq!(found.len(), says.len(), "{said}");
        for number in says {
            assert!(found.iter().any(|f| f.contains(&format!("says {number}"))), "{said}");
        }
    }

    // Captions that cannot be read are told when captions are asked for, and only then.
    put("c/captions/de.json", "{");
    support::until(|| project.contents(live.doc()).files.contains_key("captions/de.json")).await;
    for (order, told) in [
        (json!({ "format": "frames", "captions": "srt" }), true),
        (json!({ "format": "frames", "captions": "srt", "language": "fr" }), false),
        (json!({ "format": "frames" }), false),
    ] {
        let (ok, said) = export(&project, order).await;
        assert!(ok, "{said}");
        let problems = said["check"]["problems"].to_string();
        assert_eq!(problems.contains("captions/de.json"), told, "{said}");
    }

    // A number is in it once what is around it shows, and what it counts to once it is there.
    let source = "export default () => <g data-dc-id=\"all\"><text data-dc-id=\"days\" y={500}>It took 21 days</text></g>;";
    let args = json!({ "path": "c", "scene": "title", "source": source });
    assert!(project.call("write_scene", args).await.0);
    let tracks = json!({
        "all": { "enter": { "preset": "fade", "at": 0.1, "dur": 0.2 } },
        "days": { "enter": { "preset": "fade", "at": 0, "dur": 0.1 }, "exit": { "preset": "fade", "at": 0.3, "dur": 0.02 }, "--n": [[0, 0], [0.25, 44, "hold"], [0.3, 10], [0.35, 44]] },
    });
    let timing = json!({ "path": "c", "scene": "title", "tracks": tracks });
    let (ok, said) = project.call("set_timing", timing).await;
    assert!(ok, "{said}");
    for (to, says) in [(0.1, [false; 2]), (0.2, [true, false]), (0.3, [true; 2])] {
        let order = json!({ "format": "frames", "scene": "title", "from": 0.0, "to": to });
        let (ok, said) = export(&project, order).await;
        assert!(ok, "{said}");
        let found = said["check"]["findings"].to_string();
        assert_eq!([found.contains("says 21"), found.contains("counts to 44")], says, "{said}");
    }
    // It has left by then.
    let order = json!({ "format": "png", "scene": "title", "at": 0.39 });
    let (ok, said) = export(&project, order).await;
    assert!(ok && !said["check"]["findings"].to_string().contains("says 21"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
async fn captions_stay_inside_a_frame_of_another_shape() {
    let project = project().await;
    let text = "These words are long enough to be cut at both of the sides";
    let cues = json!([{ "at": 0, "until": 0.6, "text": text }]);
    let (ok, said) =
        project.call("set_captions", json!({ "path": "c", "scene": "chart", "cues": cues })).await;
    assert!(ok, "{said}");
    for (shape, fill) in [("9:16", true), ("1:1", true), ("9:16", false)] {
        let order = json!({
            "format": "png", "scene": "chart", "at": 0.1, "shape": shape, "fill": fill, "captions": "picture",
        });
        let (ok, said) = export(&project, order).await;
        assert!(ok, "{said}");
        let picture = tiny_skia::Pixmap::decode_png(&bytes(&project, &said)).unwrap();
        let light = |x: u32, y: u32| picture.pixel(x, y).is_some_and(|p| p.red() > 200);
        let (wide, high) = (picture.width(), picture.height());
        // The clip's paper is light too, where the picture does not fill the frame.
        let rows: Vec<_> = (0..high).filter(|&y| !light(0, y)).collect();
        let words: Vec<_> =
            rows.iter().flat_map(|&y| (0..wide).filter(move |&x| light(x, y))).collect();
        let (left, right) = (words.iter().min().unwrap(), words.iter().max().unwrap());
        assert!(*left > wide / 50 && *right < wide - wide / 50, "{shape} {left} {right} of {wide}");
        assert!(right - left > wide / 3, "{shape}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn captions_have_the_band_that_they_were_given() {
    let project = project().await;
    let white = "export default () => <rect width={1920} height={1080} fill=\"#ffffff\" />;\n";
    let scene = json!({ "path": "c", "scene": "chart", "source": white, "mode": "direct" });
    let (ok, said) = project.call("write_scene", scene).await;
    assert!(ok, "{said}");
    for (behind, dark) in [("band", true), ("outline", false)] {
        let cues = json!([{ "at": 0, "until": 0.6, "text": "Words" }]);
        let look = json!({ "behind": behind });
        let order = json!({ "path": "c", "scene": "chart", "cues": cues, "look": look });
        let (ok, said) = project.call("set_captions", order).await;
        assert!(ok, "{said}");
        let order = json!({ "format": "png", "scene": "chart", "at": 0.1, "captions": "picture" });
        let (ok, said) = export(&project, order).await;
        assert!(ok, "{said}");
        let picture = tiny_skia::Pixmap::decode_png(&bytes(&project, &said)).unwrap();
        let edge = |y| picture.pixel(2, y).is_some_and(|it| it.red() < 120);
        assert_eq!((0..picture.height()).any(edge), dark, "{behind}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn other_scripts_and_emoji_are_in_the_picture() {
    let project = project().await;
    let one = async |name: &str, text: &str| {
        let source = format!(
            "import {{ font }} from '@kit';\nexport default () => <text x={{40}} y={{200}} fontSize={{90}} fontFamily={{font.sans}} fill=\"#000000\">{text}</text>;\n"
        );
        let scene = json!({ "path": "c", "scene": "chart", "source": source, "mode": "direct" });
        let (ok, said) = project.call("write_scene", scene).await;
        assert!(ok, "{name}: {said}");
        let (ok, said) =
            export(&project, json!({ "format": "png", "scene": "chart", "at": 0.3 })).await;
        assert!(ok && !said["notes"].to_string().contains("No font"), "{name}: {said}");
        let file = project.root().join(said["file"].as_str().unwrap());
        tiny_skia::Pixmap::load_png(file).unwrap()
    };
    let colorful = |picture: &tiny_skia::Pixmap| {
        let all = picture.pixels().iter();
        all.filter(|it| it.red() > 200 && it.blue() < 80 && it.alpha() == 255).count()
    };
    assert!(colorful(&one("a joined emoji", "👩‍🚀").await) > 100);
    // The same words draw the same way with something else behind them.
    let area = |picture: &tiny_skia::Pixmap| -> Vec<u8> {
        let rows = (0..picture.height()).flat_map(|y| (0..70).map(move |x| (x, y)));
        rows.flat_map(|(x, y)| {
            let it = picture.pixel(x, y).unwrap();
            [it.red(), it.green(), it.blue()]
        })
        .collect()
    };
    let alone = one("Hindi", "नमस्ते").await;
    let beside = one("Hindi beside others", "नमस्ते Go 🎉 今").await;
    assert!(area(&alone) == area(&beside));
}

#[tokio::test(flavor = "multi_thread")]
async fn an_export_ends_with_the_engine() {
    let project = project().await;
    let longer = json!({ "path": "c", "change": [{ "id": "title", "seconds": 600 }] });
    let (ok, said) = project.call("edit_clip", longer).await;
    assert!(ok, "{said}");
    let order = json!({ "path": "c", "format": "frames" }).to_string();
    let (status, started) = project.ask_json("POST /api/motion/export", &order).await;
    assert_eq!(status, 200, "{started}");
    let stopped = canvas_engine::Module::stop(&project.module, &project.engine);
    let limit = std::time::Duration::from_secs(20);
    tokio::time::timeout(limit, stopped).await.expect("the export stops");
    let state = format!("GET /api/motion/export?id={}", started["id"]);
    let (_, state) = project.ask_json(&state, "").await;
    assert_eq!(state["problem"], "The export was stopped.", "{state}");
}
