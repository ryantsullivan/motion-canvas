//! A clip in a doc, a deck or a design, by the engine's embed contract: a published version, with its
//! poster as the picture and the video for hosts that can play it.

use std::path::Path;
use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use canvas_engine::embed::{
    EmbedCaptions, EmbedFile, EmbedOption, EmbedRef, EmbedRequest, EmbedVideo, EmbedView,
    placeholder, xml_escape,
};
use canvas_engine::{Engine, ToolError, doc_key, encode_query};
use clip_model::{PUBLISHED, PublishedFile, Version, version_name, version_number};

use crate::module::{KIND, MotionModule, clip_path};
use crate::publish::versions;
use crate::tools::{blocking, err};

/// A version in a picker: `Version 3, 2026-05-04`.
fn option(version: &Version) -> EmbedOption {
    let day = version.published.split('T').next().unwrap_or_default();
    EmbedOption {
        view: version_name(version.version),
        title: format!("Version {}, {day}", version.version),
    }
}

impl MotionModule {
    pub(crate) async fn embedded(
        &self,
        engine: &Arc<Engine>,
        request: &EmbedRequest,
    ) -> Result<EmbedView, ToolError> {
        let (w, h) = (request.width, request.height);
        if !(w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0) {
            return err("The frame needs a width and a height.");
        }
        let path = clip_path(&request.src)?;
        // It stays open, so that the host hears of the next version.
        self.open(engine, &path).await?;
        let live = vec![doc_key(KIND, &path)];
        let (root, folder) = (self.root.clone(), self.root.join(&path));
        let (view, at) = (request.view.clone(), path.clone());
        let drawn = blocking(move || draw(&root, &folder, &at, view.as_deref(), w, h)).await?;
        // What is missing now can be there after the next change, so the answer still names the clip.
        Ok(match drawn {
            Ok(drawn) => EmbedView { live, ..drawn },
            Err(why) => {
                let reference =
                    EmbedRef { kind: KIND.into(), src: path, view: request.view.clone() };
                EmbedView { live, ..placeholder(&reference, w, h, &why) }
            }
        })
    }

    pub(crate) async fn embeddable(&self, src: &str) -> Result<Vec<EmbedOption>, ToolError> {
        let (root, folder) = (self.root.clone(), self.root.join(clip_path(src)?));
        blocking(move || versions(&root, &folder).iter().map(option).collect()).await
    }
}

fn draw(
    root: &Path,
    folder: &Path,
    path: &str,
    view: Option<&str>,
    w: f64,
    h: f64,
) -> Result<EmbedView, String> {
    let all = versions(root, folder);
    let newest = all.first().ok_or(
        "This clip is not published yet. Open it in motion-canvas and choose Publish.".to_string(),
    )?;
    let version = match view {
        None => newest,
        Some(view) => {
            let number = version_number(view);
            all.iter()
                .find(|version| Some(version.version) == number)
                .ok_or_else(|| format!("The version {view} of this clip is not there any more."))?
        }
    };
    let name = version_name(version.version);
    let at = folder.join(PUBLISHED).join(&name);
    let poster = std::fs::read(at.join(&version.poster.file))
        .map_err(|e| format!("The clip's poster could not be read: {e}."))?;
    let svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><title>{}</title><image width="{w}" height="{h}" preserveAspectRatio="xMidYMid meet" href="data:{};base64,{}"/></svg>"#,
        xml_escape(&version.title),
        xml_escape(&version.poster.media_type),
        STANDARD.encode(poster),
    );
    let file = |file: &PublishedFile| EmbedFile {
        media_type: file.media_type.clone(),
        src: format!("{path}/{PUBLISHED}/{name}/{}", file.file),
        url: format!(
            "/api/{KIND}/published/file?path={}&version={name}&file={}&at={}",
            encode_query(path),
            encode_query(&file.file),
            // A number can be taken again after its folder was deleted, and a browser keeps a file for a
            // while.
            encode_query(&version.published)
        ),
        bytes: file.bytes,
    };
    let captions = version.captions.iter().map(|captions| EmbedCaptions {
        language: captions.language.clone(),
        label: captions.label.clone(),
        file: file(&captions.file),
    });
    Ok(EmbedView {
        svg,
        title: version.title.clone(),
        video: Some(EmbedVideo {
            view: name.clone(),
            newer: (newest.version > version.version).then(|| option(newest)),
            seconds: version.seconds,
            width: version.width,
            height: version.height,
            sound: version.sound,
            files: version.video.iter().map(file).collect(),
            poster: file(&version.poster),
            captions: captions.collect(),
            transcript: std::fs::read_to_string(at.join(&version.transcript.file)).ok(),
        }),
        ..EmbedView::default()
    })
}
