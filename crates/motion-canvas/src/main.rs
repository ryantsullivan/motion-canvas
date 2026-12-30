//! The motion-canvas engine: the shared canvas engine with the module for clips.

use std::sync::Arc;
use std::time::Duration;

use canvas_engine::{Engine, EngineConfig, Fonts};
use motion_canvas::kit::Kits;
use motion_canvas::{MotionModule, hooks};

/// The port tried first for the canvas page.
const DEFAULT_PORT: u16 = 4421;

fn main() -> anyhow::Result<()> {
    // The engine starts itself again to draw the frames of a scene, away from everything else.
    canvas_motion::run_if_child();
    let runtime = tokio::runtime::Runtime::new()?;
    let result = runtime.block_on(run());
    // What is still drawing for nobody is not waited for.
    runtime.shutdown_timeout(Duration::from_secs(1));
    result
}

async fn run() -> anyhow::Result<()> {
    let build = option_env!("MOTION_CANVAS_BUILD").unwrap_or("dev");
    let mut config =
        EngineConfig::from_env("motion-canvas", env!("CARGO_PKG_VERSION"), build, DEFAULT_PORT);
    config.instructions = motion_canvas::INSTRUCTIONS.to_string();
    if config.web_dir.is_none() {
        // In the plugin, the canvas page sits beside the binary: scripts/../web.
        config.web_dir = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent()?.parent().map(|p| p.join("web")))
            .filter(|web| web.join("index.html").is_file());
    }
    let kits = Kits::from_env(&config);
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() == Some("hook") {
        // Run by hooks/hooks.json.
        let event = args.next().unwrap_or_default();
        std::process::exit(hooks::main(&event, &config.root, &config.state_dir, &kits));
    }
    let module = MotionModule::new(config.root.clone(), kits).waking_from(config.state_dir.clone());
    let engine = Engine::new(config, vec![Arc::new(module)], Fonts::new())?;
    canvas_engine::run(engine).await
}
