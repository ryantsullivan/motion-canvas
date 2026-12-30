//! Videos, photos and captions of a clip, from the file that comes in to the video that goes out.

mod support;

use std::path::Path;
use std::process::Command;

use motion_canvas::media::Media;
use motion_canvas::{footage, sound};
use serde_json::{Value, json};
use support::{Project, write};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// The engine itself, which draws the frames.
fn project() -> Project {
    Project::drawing_with(Some(support::program()))
}

/// Make a file with the machine's ffmpeg.
fn ffmpeg(args: &str, to: &Path) {
    let args = args.split_whitespace();
    let made = Command::new("ffmpeg").args(["-v", "error", "-y"]).args(args).arg(to).status();
    assert!(made.expect("the tests need ffmpeg").success());
}

/// Two seconds of red, two of green and two of blue, with a tone.
fn film(to: &Path, more: &str) {
    let colors =
        ["red", "lime", "blue"].map(|c| format!("-f lavfi -i color={c}:s=320x180:r=25:d=2"));
    let join = "-f lavfi -i sine=d=6 -filter_complex [0][1][2]concat=n=3[v] -map [v] -map 3:a";
    ffmpeg(&format!("{} {join} -pix_fmt yuv420p {more}", colors.join(" ")), to);
}

const SCENE: &str = "import { Film } from '@motion';\nexport default () => <Film data-dc-id=\"desk\" width={1920} height={1080} />;\n";

/// What a tool answers, with its pictures.
async fn answer(project: &Project, name: &str, args: Value) -> Value {
    let message = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": { "name": name, "arguments": args } });
    canvas_engine::mcp::handle(&project.engine, message).await.unwrap()["result"].clone()
}

async fn done(project: &Project, name: &str, args: Value) -> Value {
    let (ok, out) = project.call(name, args).await;
    assert!(ok, "{name}: {out}");
    out
}

async fn refused(project: &Project, name: &str, args: Value) -> String {
    let (ok, out) = project.call(name, args).await;
    assert!(!ok, "{name}: {out}");
    out.as_str().unwrap().to_string()
}

/// The color in the middle of a picture, and how much of it is near white.
fn seen(png: &[u8]) -> ([u8; 3], f64) {
    let picture = image::load_from_memory(png).unwrap().to_rgb8();
    let middle = picture.get_pixel(picture.width() / 2, picture.height() / 2).0;
    let white = picture.pixels().filter(|p| p.0.iter().all(|c| *c > 235)).count();
    (middle, white as f64 / f64::from(picture.width() * picture.height()))
}

fn is(color: [u8; 3], main: usize) -> bool {
    (0..3).all(|c| if c == main { color[c] > 180 } else { color[c] < 80 })
}

#[tokio::test(flavor = "multi_thread")]
async fn shows_a_video_trimmed_and_split() {
    let project = project();
    let from = project.root().join("Desk (final).mp4");
    film(&from, "-c:v libx264 -c:a aac");
    let before = std::fs::read(&from).unwrap();
    let files = json!({ "path": "c", "files": ["Desk (final).mp4", "none.mov"] });
    let out = done(&project, "import_media", files.clone()).await;
    let item = &out["media"][0];
    assert_eq!(item["file"], "media/Desk-final.mp4");
    assert_eq!((&item["width"], &item["height"]), (&json!(320), &json!(180)));
    assert!((item["seconds"].as_f64().unwrap() - 6.0).abs() < 0.1 && item["sound"] == true);
    assert!(out["problems"][0].as_str().unwrap().contains("no file `none.mov`"));
    // The same file again is the one that is there.
    let again = done(&project, "import_media", files).await;
    assert_eq!(again["media"][0]["file"], "media/Desk-final.mp4");

    let src = "media/Desk-final.mp4";
    let pieces = json!([
        { "src": src, "at": 0, "in": 2.5, "out": 3.5, "gain": -6 },
        { "src": src, "at": 1, "in": 4.5, "out": 5.5, "muted": true },
        { "src": src, "at": 2, "in": 0, "out": 9 },
    ]);
    let timeline = json!({ "tracks": { "desk": { "film": pieces } } });
    let args = json!({ "path": "c", "scene": "title", "source": SCENE, "timeline": timeline });
    done(&project, "write_scene", args).await;
    let look = json!({ "path": "c", "scene": "title", "at": [0.5, 1.5, 2.5] });
    let looked = answer(&project, "look", look).await;
    let pictures = looked["content"].as_array().unwrap().iter().filter(|it| it["type"] == "image");
    let colors: Vec<_> = pictures
        .map(|it| {
            use base64::Engine;
            let png = it["data"].as_str().unwrap();
            seen(&base64::engine::general_purpose::STANDARD.decode(png).unwrap()).0
        })
        .collect();
    assert!(is(colors[0], 1) && is(colors[1], 2) && is(colors[2], 0), "{colors:?}");
    assert_eq!(std::fs::read(&from).unwrap(), before);
    for format in ["html", "lottie"] {
        let said =
            refused(&project, "export", json!({ "path": "c", "format": format, "scene": "title" }))
                .await;
        assert!(said.contains("has a video in it"), "{said}");
    }

    let live = project.live().await;
    let contents = project.contents(live.doc());
    let cues = footage::cues(&contents, |_| true);
    assert_eq!(cues.len(), 2);
    let first = json!(cues[0]);
    assert_eq!((&first["kind"], &first["scene"]), (&json!("media"), &json!("title")));
    assert_eq!(
        (&first["in"], &first["out"], &first["gain"]),
        (&json!(2.5), &json!(3.5), &json!(-6.0))
    );
    // Not past the end of the scene, which is 3 s long.
    assert_eq!(
        (json!(cues[1])["at"].clone(), json!(cues[1])["out"].clone()),
        (json!(2.0), json!(1.0))
    );
    assert!(footage::cues(&contents, |_| false).is_empty());

    // The mix has the sound of the first and the last part, the first half as loud.
    let folder = project.root().join("c");
    let media = Media::default();
    let mixed = sound::mix(&contents, &media, project.root(), &folder, 30);
    assert!(mixed.problems.is_empty());
    let track = mixed.track.unwrap();
    let loud = |from: f64, to: f64| {
        let at = |seconds: f64| (seconds * f64::from(canvas_sound::RATE)) as usize;
        let part = &track.samples[at(from)..at(to)];
        (part.iter().map(|s| f64::from(s[0]).powi(2)).sum::<f64>() / part.len() as f64).sqrt()
    };
    let (first, second, third) = (loud(0.2, 0.8), loud(1.2, 1.8), loud(2.2, 2.8));
    assert!(second < 0.001 && (third / first - 2.0).abs() < 0.1, "{first} {second} {third}");

    let outline = done(&project, "outline", json!({ "path": "c" })).await;
    let problems = outline["problems"].to_string();
    assert!(problems.contains("up to 9 s, and the file ends at 6.0 s"), "{problems}");
    assert_eq!(outline["media"][0]["file"], src);
    // As loud as the file is, with one channel or with six.
    for channels in ["mono", "5.1", "4.0"] {
        let from = project.root().join("loud.mp4");
        let sine = "sine=d=2,volume=12dB";
        let left = format!("pan={channels}|c0=c0");
        ffmpeg(
            &format!("-f lavfi -i color=red:s=64x36:d=2 -f lavfi -i {sine},{left} -c:a aac"),
            &from,
        );
        let copy = Media::default().sound(&folder, src, &from).unwrap().unwrap();
        let samples = canvas_sound::read(&copy).unwrap();
        let peak = samples[9600..48000].iter().fold(0.0f32, |peak, s| peak.max(s[0]));
        assert!((0.45..0.55).contains(&peak), "{channels}: {peak}");
    }
    // A recording can be anywhere in the clip, and nothing outside it is heard.
    std::fs::rename(project.root().join("loud.mp4"), project.root().join("c/loud.mp4")).unwrap();
    std::fs::copy(folder.join("loud.mp4"), project.root().join("out.mp4")).unwrap();
    let mut other = contents.clone();
    let cue = json!({ "id": "x", "kind": "media", "src": "../out.mp4" });
    other.clip.audio.push(serde_json::from_value(cue).unwrap());
    let problems = sound::problems(&other, &media, project.root(), &folder);
    assert!(problems[0].contains("not a path in the clip"), "{problems:?}");

    // A video without sound is no mistake, and one that is gone is said once.
    let quiet = project.root().join("quiet.mp4");
    film(&quiet, "-c:v libx264 -an");
    std::fs::rename(&quiet, folder.join(src)).unwrap();
    assert!(sound::mix(&contents, &media, project.root(), &folder, 30).track.is_none());
    assert!(sound::problems(&contents, &media, project.root(), &folder).is_empty());
    std::fs::remove_file(folder.join(src)).unwrap();
    assert!(sound::problems(&contents, &media, project.root(), &folder).is_empty());
    let outline = done(&project, "outline", json!({ "path": "c" })).await;
    assert!(outline["problems"].to_string().contains("not in the clip's folder"));
}

#[tokio::test(flavor = "multi_thread")]
async fn brings_in_photos_as_they_should_show() {
    let project = project();
    let dir = project.root().to_path_buf();
    // Held upright: the lens saw it on its side, and the file says so.
    let mut jpeg = Vec::new();
    let wide =
        image::RgbImage::from_fn(60, 40, |x, _| image::Rgb([if x < 30 { 255 } else { 0 }, 0, 0]));
    wide.write_to(&mut std::io::Cursor::new(&mut jpeg), image::ImageFormat::Jpeg).unwrap();
    let exif = b"Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0";
    let mut turned = vec![0xff, 0xd8, 0xff, 0xe1, 0, exif.len() as u8 + 2];
    turned.extend(exif);
    turned.extend(&jpeg[2..]);
    std::fs::write(dir.join("phone.JPG"), turned).unwrap();
    // As on a card that nobody may write to.
    let mut only_read = std::fs::metadata(dir.join("phone.JPG")).unwrap().permissions();
    only_read.set_readonly(true);
    std::fs::set_permissions(dir.join("phone.JPG"), only_read).unwrap();
    image::RgbImage::new(5000, 100).save(dir.join("wide.png")).unwrap();
    write(&dir, "drawing.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"/>");
    let files = json!({ "path": "c", "files": ["phone.JPG", "wide.png", "drawing.svg"] });
    let out = done(&project, "import_media", files).await;
    let sizes: Vec<_> = out["media"]
        .as_array()
        .unwrap()
        .iter()
        .map(|it| (it["file"].as_str().unwrap(), it["width"].as_u64(), it["height"].as_u64()))
        .collect();
    assert_eq!(sizes[0], ("media/phone.jpg", Some(40), Some(60)));
    assert_eq!(sizes[1].1, Some(3840));
    assert_eq!(sizes[2], ("media/drawing.svg", Some(64), Some(64)));
    let upright = image::open(dir.join("c/media/phone.jpg")).unwrap().to_rgb8();
    assert!(upright.get_pixel(20, 5).0[0] > 200 && upright.get_pixel(20, 55).0[0] < 50);

    std::fs::write(dir.join("a.heic"), b"\0\0\0\x18ftypheic\0\0\0\0mif1heic").unwrap();
    write(&dir, "notes.mp4", "these are words");
    write(&dir, "empty.png", "");
    for (file, why) in [("a.heic", "HEIC"), ("notes.mp4", "not a video"), ("empty.png", "is empty")]
    {
        let said = refused(&project, "import_media", json!({ "path": "c", "files": [file] })).await;
        assert!(said.contains(why), "{said}");
    }
    // A narration that a browser recorded is no broken video.
    ffmpeg("-f lavfi -i sine=d=1 -c:a libopus", &dir.join("c/media/narration-1.webm"));
    let outline = done(&project, "outline", json!({ "path": "c" })).await;
    assert!(!outline["media"].to_string().contains("narration"), "{outline}");
    std::fs::remove_file(dir.join("c/media/narration-1.webm")).unwrap();
    let left = std::fs::read_dir(dir.join("c/media")).unwrap().count();
    assert_eq!(left, 3, "something that was refused is still there");
}

/// One request to the engine, with its answer whole.
async fn send(project: &Project, port: u16, line: &str, body: &[u8]) -> (u16, Vec<u8>) {
    let kind = if body.starts_with(b"{") { "application/json" } else { "application/octet-stream" };
    let head = format!(
        "{line} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nX-Canvas-Token: {}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        project.engine.token(),
        body.len()
    );
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    stream.write_all(head.as_bytes()).await.unwrap();
    stream.write_all(body).await.unwrap();
    let mut out = Vec::new();
    stream.read_to_end(&mut out).await.unwrap();
    let split = out.windows(4).position(|it| it == b"\r\n\r\n").unwrap();
    let status = String::from_utf8_lossy(&out[..split]);
    let status = status.split(' ').nth(1).unwrap().parse().unwrap();
    (status, out[split + 4..].to_vec())
}

#[tokio::test(flavor = "multi_thread")]
async fn takes_in_a_file_from_the_page_and_plays_a_copy() {
    let project = project();
    canvas_engine::hub::start(&project.engine).await.unwrap();
    let port = project.engine.addr().unwrap().port();
    let from = project.root().join("walk.webm");
    ffmpeg(
        "-f lavfi -i testsrc2=s=1280x720:r=30:d=3 -c:v libvpx -deadline realtime -cpu-used 8 -b:v 6M",
        &from,
    );
    let bytes = std::fs::read(&from).unwrap();
    assert!(bytes.len() > 100_000);
    let to = "POST /api/motion/media?path=c&name=C%3A%5CA%20walk.webm";
    let (status, body) = send(&project, port, to, &bytes).await;
    let item: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!((status, &item["file"]), (200, &json!("media/A-walk.webm")), "{item}");
    assert_eq!(item.get("sound"), None);
    assert_eq!(std::fs::read(project.root().join("c/media/A-walk.webm")).unwrap(), bytes);
    let (status, body) =
        send(&project, port, "POST /api/motion/media?path=c&name=a.mp4", b"no").await;
    let said = String::from_utf8(body).unwrap();
    assert!(status == 422 && said.contains("“a.mp4” is not a video"), "{said}");
    let (_, body) = send(&project, port, "GET /api/motion/media/all?path=c", b"").await;
    let all: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(all["media"].as_array().unwrap().len(), 1);

    let ask = "GET /api/motion/film?path=c&src=media/A-walk.webm";
    let copy = loop {
        let (status, body) = send(&project, port, ask, b"").await;
        if status == 200 {
            break body;
        }
        assert_eq!(status, 202, "{}", String::from_utf8_lossy(&body));
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    };
    let file = project.root().join("copy.webm");
    std::fs::write(&file, copy).unwrap();
    let info = canvas_motion::Ffmpeg::find().unwrap().film(&file).unwrap();
    assert_eq!((info.width, info.height, &*info.codec), (960, 540, "vp8"));
    assert!((info.seconds.unwrap() - 3.0).abs() < 0.1);
    for wrong in ["media/../clip.json", "media/none.mp4", "../../etc/passwd", "media/.a.mp4"] {
        let ask = format!("GET /api/motion/film?path=c&src={wrong}");
        assert_eq!(send(&project, port, &ask, b"").await.0, 404, "{wrong}");
    }

    let text = b"1\n00:00:01,000 --> 00:00:04,000\nOver the cut";
    let (_, body) = send(&project, port, "POST /api/motion/captions/read?path=c", text).await;
    let read: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        read["cues"][1],
        json!({ "scene": "chart", "at": 0.0, "until": 1.0, "text": "Over the cut" })
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn exports_with_captions() {
    let project = project();
    let black = "export default () => <rect data-dc-id=\"b\" width={1920} height={1080} fill=\"#000\" />;\n";
    for scene in ["title", "chart"] {
        let args = json!({ "path": "c", "scene": scene, "source": black });
        done(&project, "write_scene", args).await;
    }
    let cues = json!([
        { "scene": "chart", "at": 0.1, "until": 0.4, "text": "Then it takes fifteen days, all of the year, for everyone who starts" },
        { "scene": "title", "at": 0, "until": 0.2, "text": "Hi" },
    ]);
    let short = json!({ "path": "c", "change": [
        { "id": "title", "seconds": 0.2 }, { "id": "chart", "seconds": 0.5 } ] });
    done(&project, "edit_clip", short).await;
    let out = done(&project, "set_captions", json!({ "path": "c", "cues": cues })).await;
    assert_eq!(out["captions"], json!([{ "language": "en", "cues": 2, "toCheck": 2 }]));
    assert!(out["problems"].to_string().contains("too short to read"));
    support::until(|| project.root().join("c/captions/en.json").is_file()).await;
    let saved = project.text("c/captions/en.json");
    assert!(saved.contains(
        "    {\"scene\":\"title\",\"at\":0,\"until\":0.2,\"text\":\"Hi\",\"check\":true},\n"
    ));

    let export = |captions: &str| json!({ "path": "c", "height": 720, "captions": captions });
    let film = done(&project, "export", export("picture")).await;
    assert!(film["notes"].to_string().contains("2 captions were written by the AI"), "{film}");
    let frame = |at: &str| {
        let to = project.root().join(format!("{at}.png"));
        let from = project.root().join(film["file"].as_str().unwrap());
        ffmpeg(&format!("-ss {at} -i {} -frames:v 1", from.display()), &to);
        seen(&std::fs::read(to).unwrap()).1
    };
    let (none, some) = (frame("0.23"), frame("0.4"));
    assert!(none == 0.0 && some > 0.005, "{none} {some}");

    let film = done(&project, "export", export("srt")).await;
    assert_eq!(film["captions"], "c/build/onboarding.srt");
    let srt = project.text("c/build/onboarding.srt");
    assert!(
        srt.starts_with("1\n00:00:00,000 --> 00:00:00,200\nHi\n\n2\n00:00:00,300 -->"),
        "{srt}"
    );
    // A part has only its own, from its own start.
    let mut part = export("vtt");
    part["from"] = json!(0.4);
    let film = done(&project, "export", part).await;
    let vtt = project.text(film["captions"].as_str().unwrap());
    assert!(!vtt.contains("Hi") && vtt.contains("00:00:00.000 -->"), "{vtt}");
    for (format, captions, language, why) in [
        ("html", "picture", "en", "as an SRT or VTT file"),
        ("png", "srt", "en", "A picture has no file"),
        ("mp4", "srt", "de", "no captions in `de`"),
    ] {
        let mut order = export(captions);
        (order["format"], order["language"]) = (json!(format), json!(language));
        let said = refused(&project, "export", order).await;
        assert!(said.contains(why), "{said}");
    }

    // A scene takes its captions with it, and a file brings others in.
    done(&project, "edit_clip", json!({ "path": "c", "remove": ["chart"] })).await;
    let scene = done(&project, "read_scene", json!({ "path": "c", "scene": "title" })).await;
    assert_eq!(scene["captions"]["en"][0]["text"], "Hi");
    // In the letters of an older program.
    let old = [srt.as_bytes(), b"\n3\n00:00:00,250 --> 00:00:00,280\nIt\x92s a caf\xe9\n"].concat();
    std::fs::write(project.root().join("de.srt"), old).unwrap();
    let args = json!({ "path": "c", "language": "de", "file": "de.srt" });
    let out = done(&project, "set_captions", args).await;
    assert_eq!(out["captions"][0], json!({ "language": "de", "cues": 1, "toCheck": 0 }));
    assert_eq!(out["captions"][1]["cues"], 1);
    done(&project, "set_captions", json!({ "path": "c", "language": "en", "cues": [] })).await;
    let gone = project.root().join("c/captions/en.json");
    support::until(|| !gone.exists()).await;
    for (args, why) in [
        (json!({ "path": "c" }), "Give the captions"),
        (json!({ "path": "c", "language": "German", "cues": [] }), "not the code"),
        (json!({ "path": "c", "scene": "x", "cues": [] }), "no scene `x`"),
        (
            json!({ "path": "c", "cues": [{ "at": 0, "until": 1, "text": "A" }] }),
            "Say which `scene`",
        ),
        (json!({ "path": "c", "file": "c/clip.json" }), "no captions in it"),
    ] {
        let said = refused(&project, "set_captions", args).await;
        assert!(said.contains(why), "{said}");
    }
}
