# motion-canvas

A live motion editor packaged as a Claude Code plugin. One local process, the shared canvas engine
(Rust, from canvas-design-system) linked with the motion module, is both the stdio MCP server and the web
canvas on 127.0.0.1. Every clip is a folder of plain files in the repo.

## Layout

- `crates/clip-model`: `clip.json`, the clip folder and scene timing. Pure Rust with no I/O.
- `crates/motion-canvas`: the motion module for the engine (store, undo, MCP tools, routes, hooks) and
  the plugin's binary.
- `crates/clip-speech`: writes down speech and reads text aloud, with models that run on this machine.
- `canvas/`: the canvas page (`@motion-canvas/canvas`), with the preview's frame in `frame/`, the page
  that a clip is exported as in `player/`, browser tests against the real engine in `e2e/`, and the README's
  pictures in `readme/`. `person/` finds a person in the camera's picture; after changing it run
  `node scripts/build-person.mjs`.
- `skills/`: how Claude makes and changes clips, and the plugin's commands.
- `templates/`: the clips that a new one can start from, listed in `templates.json`. They are what people see
  first: look at every frame you change, and keep companies and figures made up.
- `starter-kit/`: the neutral kit; the plugin ships `starter-kit/kit/`.
- `letters/`: open fonts for what a kit's fonts lack: other scripts, symbols and emoji. They come from
  `node scripts/build-letters.mjs`, at the versions in `scripts/letters.versions.json`.
- Plugin files at the root: `.claude-plugin/`, `.mcp.json`, `hooks/`, and `assets/` with the plugin's
  icon, which comes from `plugin-icons/` in canvas-design. `scripts/assemble-plugin.mjs` puts the
  installable tree together.
- `vendor/canvas-design`: the shared design system and engine, vendored with
  `node scripts/design-sync.mjs <tag-or-commit>` from the public repository canvas-design-system. Never edit it
  here; change it there and sync again. The timeline format, the time runtime and the renderers live only there.
- `schemas/` and `examples/`: the schema of `clip.json`, and a made-up clip that follows it.
- `evals/`: what Claude does with the plugin's skills, with the engine's tools mocked. After changing a tool, run
  `UPDATE_EVAL_TOOLS=1 cargo test -p motion-canvas --test eval_tools`.
- `docs/PARITY.md` has the 22 checks of what the plugin has to do at least, each with its test. Tick a line in the pull
  request that completes it.
- `docs/FORMAT.md` is the contract for the files and the live document, `docs/ARCHITECTURE.md` explains
  how the parts fit, and `docs/DECISIONS.md` logs defaults chosen without asking.

## Rules

- Linux and Windows, both on 64-bit x86. The release binaries need nothing installed and ship in
  `scripts/`, never in a top-level `bin/` and never through Git LFS. Nothing is fetched at run time,
  but a speech model that the person has agreed to download (`crates/clip-speech/src/models.rs`).
- Paths that Claude, the page or a file sees are written with `/` on both systems (`project_path`), and
  no hook or script of the plugin may need a shell. Before pushing, also run
  `cargo clippy --all-targets --target x86_64-pc-windows-gnu -- -D warnings`.
- Pure Rust dependencies for the engine; pure JavaScript or WebAssembly for the page. Pin exact
  versions of JavaScript packages. After a change of dependencies run
  `node scripts/check-licences.mjs --write`. Never add GSAP or Remotion.
- Run `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` and
  `pnpm check && pnpm licences` before pushing, and
  `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium pnpm test:e2e` after a change to the page or its routes. Never run `playwright install` locally.
- A frame depends only on the clip's files and the time, never on the clock, the network or the
  machine.
- A change to what a person sees or does updates `README.md` in the same pull request, with real
  screenshots (`pnpm pictures`, into `assets/readme/`; look at each one that changed). Describe only what works on `main`.
- A change to the files or the live document changes `docs/FORMAT.md`, the schema and an example in
  the same pull request.
- Keep pull requests small. Squash-merge your own once "Everything passed" is green and a `/code-review` pass has
  no open findings. The slow checks run only with the label "ready to merge": merge main into the branch, push, and
  then put it on, once.
- Write user-facing copy in plain, calm sentences, in sentence case, with no exclamation marks.
- Keep the repo generic: no company, client, brand or work-environment names anywhere (code,
  comments, docs, tests, commit messages, branch names, pull request text). Say "a sandboxed,
  ephemeral cloud dev environment" or "your organization", and use a made-up company in examples. CI's
  `names` job enforces this.
