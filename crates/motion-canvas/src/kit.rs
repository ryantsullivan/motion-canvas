//! The kit a clip takes its look from: an installed kit plugin, or the neutral starter kit that ships
//! with this plugin.

use std::path::{Path, PathBuf};

use canvas_engine::EngineConfig;
use canvas_engine::kits::{self, FoundKits, Kit, KitSearch, KitSettings, KitSource};

/// The kit that ships with the plugin, and the one a clip uses until it names another.
pub const STARTER: &str = "starter";

/// Where kits are looked for.
#[derive(Clone, Debug)]
pub struct Kits {
    /// The starter kit's folder.
    pub starter: Option<PathBuf>,
    pub search: KitSearch,
}

/// The kit a clip is shown with, and what there is to say about it.
#[derive(Clone, Debug)]
pub struct ClipKit {
    pub kit: Option<Kit>,
    /// Why it is not the kit the clip names, or not a version the project accepts.
    pub problems: Vec<String>,
}

impl Kits {
    /// The starter kit beside the binary (`starter-kit/kit/` in the plugin, or in the repository
    /// around a development build), and the installed ones.
    pub fn from_env(config: &EngineConfig) -> Self {
        let exe = std::env::current_exe().ok();
        let starter = exe.iter().flat_map(|exe| exe.ancestors().skip(1)).find_map(|dir| {
            let kit = dir.join("starter-kit/kit");
            kit.join("kit.json").is_file().then_some(kit)
        });
        Self { starter, search: KitSearch::from_env(config) }
    }

    /// The starter kit as it ships.
    pub fn starter(&self) -> Result<Kit, String> {
        let dir = self.starter.as_ref().ok_or("This build has no starter kit.")?;
        let kit = kits::load(dir, KitSource::Plugin).map_err(|problem| problem.errors.join(" "))?;
        match kit.fonts.iter().find(|font| kit.file(&font.file).is_none()) {
            Some(font) => Err(format!("The starter kit has no file `{}`.", font.file)),
            None => Ok(kit),
        }
    }

    /// Every kit a clip here can use, the starter kit included, ordered by label.
    pub fn all(&self) -> FoundKits {
        let mut found = kits::discover(&self.search);
        let settings = &found.settings;
        let offered = !settings.locked || settings.kit.as_deref() == Some(STARTER);
        // A copy named by hand or installed wins, so a kit's authors can work on the starter too.
        if offered && !found.kits.iter().any(|kit| kit.id == STARTER) {
            found.kits.extend(self.starter());
            found.kits.sort_by_key(|kit| kit.label.to_lowercase());
        }
        found
    }

    /// The id of the kit a new clip starts with: the project's own, or the starter kit.
    pub fn default_id(&self) -> String {
        KitSettings::read(self.search.root.as_deref().unwrap_or(Path::new(".")))
            .kit
            .unwrap_or_else(|| STARTER.into())
    }

    /// The kit for a clip that names `id`: the project's when it is locked to one, and the starter
    /// kit when the one it should be is not here.
    pub fn for_clip(&self, id: &str) -> ClipKit {
        let found = self.all();
        let mut problems = found.settings.problems.clone();
        let (kit, locked) = found.settings.choose(Some(id));
        let kit = kit.unwrap_or_else(|| id.to_string());
        problems.extend(locked.map(|why| format!("{why} It is shown in place of `{id}`.")));
        match find(&found, &kit) {
            Ok(it) => {
                problems.extend(broken(&found, &kit).map(|why| {
                    format!("{why} Another copy of it, version {}, is shown.", it.version)
                }));
                problems.extend(found.settings.version_problem(&kit, &it.version));
                ClipKit { kit: Some(it), problems }
            }
            Err(why) if kit != STARTER => {
                let starter = self.starter().ok();
                let instead = match starter {
                    Some(_) => " The starter kit is shown in its place.",
                    None => "",
                };
                problems.push(format!("{why}{instead}"));
                ClipKit { kit: starter, problems }
            }
            Err(why) => {
                problems.push(why);
                ClipKit { kit: None, problems }
            }
        }
    }
}

fn find(found: &FoundKits, id: &str) -> Result<Kit, String> {
    if let Some(kit) = found.kits.iter().find(|kit| kit.id == id) {
        return Ok(kit.clone());
    }
    Err(broken(found, id).unwrap_or_else(|| format!("The kit `{id}` is not installed.")))
}

/// Why a kit that was found cannot be used.
fn broken(found: &FoundKits, id: &str) -> Option<String> {
    let problem = found.problems.iter().find(|p| p.id.as_deref() == Some(id))?;
    Some(format!("The kit `{id}` cannot be used. {}", problem.errors.join(" ")))
}
