//! The start-up check, on machines made up of small scripts. Windows runs no scripts as programs, so
//! there the files are empty and only looked for.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use canvas_engine::kits::KitSearch;
use motion_canvas::hooks::session_start;
use motion_canvas::kit::Kits;
#[cfg(unix)]
use motion_canvas::machine::Format;
use motion_canvas::machine::{Ffmpeg, Machine};

/// Held while a test writes and runs programs. A process that another test starts at that moment would
/// hold the file open for writing, and Linux does not run a file that is being written.
static ALONE: Mutex<()> = Mutex::new(());

fn alone() -> MutexGuard<'static, ()> {
    ALONE.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(unix)]
fn program(file: &Path, script: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, format!("#!/bin/sh\n{script}\n")).unwrap();
    std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// An ffmpeg with these encoders.
#[cfg(unix)]
fn ffmpeg(file: &Path, encoders: &[&str]) {
    let list: String = encoders.iter().map(|e| format!(" V....D {e}   About {e}\n")).collect();
    program(
        file,
        &format!(
            "case \"$2\" in\n-version) echo 'ffmpeg version 7.1 Copyright';;\n-encoders) printf '%s' 'Encoders:\n V..... = Video\n ------\n{list}';;\nesac"
        ),
    );
}

fn machine(vars: &[(&str, PathBuf)]) -> Machine {
    let var = |name: &str| {
        vars.iter().find(|(n, _)| *n == name).map(|(_, v)| OsString::from(v.as_os_str()))
    };
    Machine { ffmpeg: Ffmpeg::find(var), chromium: None }
}

fn starter() -> PathBuf {
    Path::new(&std::env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("../../starter-kit/kit")
}

fn kits(starter: PathBuf, root: &Path) -> Kits {
    let search = KitSearch { root: Some(root.into()), ..Default::default() };
    Kits { starter: Some(starter), search }
}

#[cfg(unix)]
#[test]
fn says_what_a_full_machine_can_export() {
    let _alone = alone();
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join("bin");
    let all = ["libx264", "aac", "libvpx-vp9", "libopus", "gif", "prores_ks"];
    ffmpeg(&bin.join("ffmpeg"), &all);
    let machine =
        Machine { chromium: Some(bin.join("chromium")), ..machine(&[("PATH", bin.clone())]) };
    assert_eq!(
        machine.describe(),
        "ffmpeg 7.1 on this machine can write MP4, WebM, GIF, MOV with a clear background. \
         Chromium is here for scenes that need a browser."
    );
    let answer = session_start(&kits(starter(), dir.path()), &machine);
    assert!(answer.get("systemMessage").is_none(), "{answer}");
    let said = answer["hookSpecificOutput"]["additionalContext"].as_str().unwrap();
    assert!(said.starts_with("motion-canvas: ffmpeg 7.1"), "{said}");
}

#[cfg(unix)]
#[test]
fn says_what_is_missing() {
    let _alone = alone();
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join("bin");
    assert!(machine(&[("PATH", bin.clone())]).describe().starts_with("There is no working ffmpeg"));

    ffmpeg(&bin.join("ffmpeg"), &["gif", "aac"]);
    let some = machine(&[("PATH", bin.clone())]);
    assert!(some.ffmpeg.as_ref().unwrap().writes(Format::Gif));
    assert!(some.describe().starts_with(
        "ffmpeg 7.1 on this machine can write GIF, and has no encoder for MP4, WebM, MOV"
    ));
    assert!(some.describe().contains("There is no Chromium"));

    program(&bin.join("ffmpeg"), "exit 1");
    assert_eq!(machine(&[("PATH", bin.clone())]).ffmpeg, None);

    // A program that hangs does not hold up the session.
    program(&bin.join("ffmpeg"), "exec sleep 60");
    let start = std::time::Instant::now();
    assert_eq!(machine(&[("PATH", bin)]).ffmpeg, None);
    assert!(start.elapsed().as_secs() < 20);
}

#[cfg(unix)]
#[test]
fn takes_the_ffmpeg_that_an_export_takes() {
    let _alone = alone();
    let dir = tempfile::tempdir().unwrap();
    let at = |folder: &str| dir.path().join(folder).join("ffmpeg");
    ffmpeg(&at("small"), &["gif"]);
    ffmpeg(&at("whole"), &["libx264", "aac"]);
    let path = |folders: &[&str]| {
        PathBuf::from(std::env::join_paths(folders.iter().map(|it| dir.path().join(it))).unwrap())
    };
    let both = path(&["none", "small", "whole"]);
    assert_eq!(machine(&[("PATH", both.clone())]).ffmpeg.unwrap().path, at("whole"));
    assert_eq!(machine(&[("PATH", path(&["small"]))]).ffmpeg.unwrap().path, at("small"));

    let own = [("MOTION_CANVAS_FFMPEG", at("small")), ("PATH", both.clone())];
    assert_eq!(machine(&own).ffmpeg.unwrap().path, at("small"));
    let gone = [("MOTION_CANVAS_FFMPEG", at("gone")), ("PATH", both)];
    assert_eq!(machine(&gone).ffmpeg, None);
}

#[cfg(windows)]
#[test]
fn says_how_to_get_ffmpeg() {
    let said = machine(&[]).describe();
    assert!(said.contains("winget install Gyan.FFmpeg"), "{said}");
}

#[test]
fn an_install_without_its_kit_is_told_to_the_person() {
    let _alone = alone();
    let dir = tempfile::tempdir().unwrap();
    let answer = session_start(&kits(dir.path().join("none"), dir.path()), &Machine::default());
    let text = answer["systemMessage"].as_str().unwrap();
    assert!(text.starts_with("This motion-canvas install is incomplete."), "{text}");
}

#[test]
fn a_kit_that_cannot_be_used_is_named() {
    let _alone = alone();
    let dir = tempfile::tempdir().unwrap();
    let kit = dir.path().join("acme/kit");
    std::fs::create_dir_all(&kit).unwrap();
    std::fs::write(kit.join("kit.json"), "{").unwrap();
    let mut kits = kits(starter(), dir.path());
    kits.search.local = Some(dir.path().join("acme"));
    let answer = session_start(&kits, &Machine::default());
    let said = answer["hookSpecificOutput"]["additionalContext"].as_str().unwrap();
    assert!(said.contains("cannot be used."), "{said}");
}
