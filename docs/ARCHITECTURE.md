# Architecture

motion-canvas is one process: the shared canvas engine from canvas-design (see
`vendor/canvas-design/engine/ARCHITECTURE.md`) linked with the module for clips. Claude Code starts it
over stdio from `.mcp.json`. It also serves the canvas on 127.0.0.1, port 4421 when it is free, where a
sandboxed, ephemeral cloud dev environment can forward it to the browser.

## The parts

- **Clip model** (`crates/clip-model`). `clip.json`, the files of a clip's folder and when each scene
  starts. It has no I/O. `docs/FORMAT.md` is the contract.
- **Motion module** (`crates/motion-canvas`). What the engine loads, and the `motion-canvas-engine`
  binary: the clip in its live document (`live.rs`), the folder it is read from and saved to
  (`store.rs`), the undo stack (`history.rs`), Claude's tools (`tools.rs`, with those that change a clip in
  `edits.rs` and the script in `script.rs`), what holds a call to its schema (`args.rs`), what Claude is on (`presence.rs`) and the page's routes (`routes.rs`).
- **Review.** `talk.rs` has Claude's side of the comments. Which of them wait for Claude, and how it is woken
  for one, is in the shared crate `canvas-talk`. `suggest.rs` turns a change by any tool into a suggestion:
  the call runs with a _landing_, and `MotionModule::edit` looks there before it changes the clip, so a new tool
  only has to wrap its schema in `with_landing`. `pace.rs` finds words that go before they are read, and `still.rs` time in which nothing
  happens: it has a scene drawn small, up to five times a second, and compares the frames. On the
  page it is `canvas/src/review/`: `review.ts` holds the threads and the suggestions, and the editor shows the
  clip that `Review.over` gives it, which is the live one or the one with a suggestion.
- **From a scene to a frame.** `scene.rs` makes a scene ready to be drawn: its code compiled, its imports
  checked, its pictures read, and the module `@kit` from `style.rs`. `parts.rs` has the drawings that scenes share, which
  `data.rs` hands on as modules, to the page too. `film.rs` gives that to
  `canvas-motion` for a frame, a scene's picture or a video. Drawing runs in child processes of the same
  binary, which `main.rs` hands to `canvas_motion::run_if_child` before anything else.
- **Exports.** `export.rs` holds the formats, works out which frames of which scenes an order is for, and
  makes the video files. Each other kind has a file of its own: `pictures.rs`, `edit_list.rs`,
  `lottie_file.rs` and `web_page.rs`. `framing.rs` puts the picture in a frame of another shape, and
  `cost.rs` says how long an export takes to make. `check.rs` is asked first, and never stops one. The single web page
  is `canvas/player/`, built into one file, which `web_page.rs` fills with the clip. It plays scenes with
  the same player as the preview, and its policy lets nothing load. What people say in it stays in the copy that they save, and
  `canvas/src/review/fromPage.ts` brings it into the live clip. A copy comes from outside, so it is only read as
  data, and its comments are marked `via`, so that they never ask Claude for anything.
- **Rows, charts and diagrams.** `rows.rs` reads the tables in `data/`, `diagram.rs` takes an SVG file apart, and
  `data.rs` makes the module `@data` of what a scene's code names. `@chart` is written in `canvas/charts/`, and
  `pnpm -C canvas charts` makes `crates/motion-canvas/js/charts.js` of it, which is checked in: the engine has it
  built in and the preview has the same file. `bind.rs` has Claude's tools for them, `sheets.rs` compares a copy
  with its workbook, and `check.rs` says what needs a look, with `numbers.rs` for numbers that no row has, and `legible.rs` for
  words that are hard to read and colours that the kit does not have. That one asks `canvas-motion` which words
  a finished frame shows, where, how large and on what.
- **Sound** (`sound.rs`). `canvas-sound` in canvas-design mixes the sounds of a clip into one track. The page,
  the video and Claude's `set_audio` all get theirs from `sound::mix`, so what is heard on the canvas is what
  is exported. On the page, `speaker.ts` keeps that track with the playhead, `SoundsView.tsx` and
  `SoundPanel.tsx` show the sounds, and `Recorder.tsx` records narration, which `takes.ts` cuts into scenes.
- **Publishing** (`publish.rs`). A version of a clip in its `published/` folder, made with the same `export::write`
  as any export. `embed.rs` answers the other canvases with one, by the engine's embed contract, and
  `EmbeddedVideo` in canvas-design plays it, on their pages and in `Publish.tsx`.
- **All files** (`files.rs`). What the shared page of every file in the project asks of clips: their titles, pictures,
  words, the workbooks they have rows from, and what waits in them, and a new one, another title, a copy and a delete.
  The page itself comes with the engine. The canvas has a page of its own for a new clip, with the templates and the import of a
  deck. With an engine that has no page of all files, "All files" leads there, and it lists the clips too.
- **Decks** (`deck.rs`). A clip from a deck of deck-canvas. The words come from the deck's folder. The pictures
  come from the deck's own canvas, through the same embed contract.
- **Videos, photos and captions.** `media.rs` takes files in, says what they are, and makes the small copies
  that the preview plays (`build/.preview/`). `footage.rs` works out from the timelines which pieces play:
  their frames, their sound as cues, and what is wrong with them. `captions.rs` has Claude's tool for
  captions, and the files they come from and go to. `js/captions.js` draws them over a scene, in the preview
  and in exports, so both look the same.
- **Speech.** `crates/clip-speech` runs the models: Whisper writes down what is said, and Kokoro reads aloud. It
  keeps them in one folder for all projects, takes only files with the size and the SHA-256 that it knows, and
  downloads with the machine's own `curl`. `speech.rs` has Claude's tools and the tasks behind the page's routes,
  places what was heard as captions, and holds the AI voice to the clip's kit. `js/label.js` draws "AI-generated
  voice" over a scene, in the preview and in exports.
- **Making things on the canvas** (`canvas/src/`). `placing.ts` knows how each kind of element is moved, resized
  and lined up, as edits of its code. `arranging.ts` holds a drag: the frame shows it by moving the picture
  (`carry` in `protocol.ts`), and the code is written when it is let go. `looks.ts` sets colors and sizes,
  `adding.ts` puts in new things, and `carrying.ts` copies and pastes with the shared clipboard of canvas-design.
- **Recording** (`canvas/src/`). `RecordDialog.tsx` is what a person sees, `recording.ts` records a file each of the
  screen and of the camera, and `landing.ts` makes a scene of them. `blur.ts` blurs what is behind the person, in
  a worker, with a small model in WebAssembly that is part of the page (`canvas/person/`). `speech.ts` and
  `SpeechDialog.tsx` ask before a download and put the captions or the voice into the clip.
- **Canvas page** (`canvas/`). React, with the parts of canvas-design. `editor.ts` holds everything the
  page knows and is the only thing that changes the clip; `clip.ts` reads and writes the live document,
  and `timing.ts` has the arithmetic of time. `films.ts` and `captions.ts` do the same for the pieces of
  videos and for captions, `filming.ts` and `captioning.ts` are what a person does to them, and `previews.ts`
  gets the copies of videos for the preview. The playhead is not in the React state, so playing and
  scrubbing draw nothing but what follows it. There are three views of the same clip: the scenes with their
  timeline, the storyboard (`Storyboard.tsx`) and the script (`Script.tsx`). The address keeps which one is
  open, as `#storyboard`.
- **Preview** (`canvas/frame/`). The scenes' code runs in an iframe without an origin or a network, and the
  two sides talk over a port (`protocol.ts`). It plays scenes with the same player that draws the video,
  and keeps every scene loaded, so that going to another one never waits.
- **Templates** (`templates/`). Finished clips that a new one can start from, as ordinary clip folders.
  `templates.json` names them in the order they are offered, and is built into the program; their folders
  ship with the plugin and are read when they are needed. `templates.rs` reads them, `new_clip` and
  `POST /clips` copy one, and `Templates.tsx` shows them.
- **Skills** (`skills/`). How Claude makes and changes clips, and the plugin's commands.
- **Timelines and rendering** live in canvas-design, so that this repository holds no copy of them and
  other canvases can use them.
- **Letters** (`letters/`). Open fonts, under the SIL Open Font License, for the scripts, symbols and emoji that
  a kit's fonts lack, in small files by the characters in them. `letters.rs` picks the few that a clip needs, and
  the page, the renderer and the exported web page all get those.
- **Starter kit** (`starter-kit/`). The neutral kit that clips use until another is chosen: tokens,
  fonts and a logo. The plugin ships `starter-kit/kit/`. It is not in a top-level `kit/`, which would
  make the engine list motion-canvas itself as a brand kit. Other kits are plugins of their own, found
  by the engine (`vendor/canvas-design/docs/KITS.md`).
- **Hooks** (`hooks/`). `hooks/hooks.json` runs `motion-canvas-engine hook <event>`, which never asks
  the running engine. At the start of a session it says when the install is incomplete and what this
  machine has for exports (`crates/motion-canvas/src/machine.rs`). After Claude edits a clip's file
  with its own tools, it says when the file no longer reads or compiles, or when a move would not play as written.
  When a comment is sent to Claude, the engine leaves a note in its state folder. `listen` runs beside the
  session, waits for one and ends with code 2, which wakes Claude, and `prompt-submit` tells of those that
  came while it worked.

## The page's routes

Under `/api/motion`, behind the engine's token, Host and Origin checks. Everything else a page changes
goes through the live document.

| Route                                      | What it does                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /frame`                               | The page of the preview, with its own policy: no origin, no network.                                                                                                                                                                                                                                                                                                  |
| `GET /clips`                               | Every clip of the project, last changed first, each with the scene whose picture stands for it.                                                                                                                                                                                                                                                                       |
| `POST /clips`                              | Takes `{ title, shape }` or `{ title, template }`, makes the clip in a folder of its own, and answers `{ path, doc }`.                                                                                                                                                                                                                                                |
| `GET /templates`                           | The templates, each with its length and scenes.                                                                                                                                                                                                                                                                                                                       |
| `GET /templates/card?template=&scene=`     | A picture of a scene of a template, as a PNG in the look of the project's kit.                                                                                                                                                                                                                                                                                        |
| `GET /kit?path=`                           | The look of the clip: the code of `@kit`, its fonts as a stylesheet, the fonts for letters of the clip that those lack (`letters`), its colours by name, what is wrong with it, and the kits to choose from. With `suggestion`, of the clip as that one makes it.                                                                                                     |
| `POST /compile`                            | Takes `{ path, scene, source, files, seen }`, with the rows that the page has in `files`. Answers `{ code, elements, pictures, modules, ids }`, or `{ problem }`. `modules` is the code of what it imports of the clip's rows and diagrams. With `seen`, the code that the page had before, `ids` has the new id of each element by its old one.                      |
| `POST /edit`                               | Takes `{ scene, source, edits, seen }` and answers `{ source, ids, created }`, or `{ refused }` with why it cannot be made. It changes nothing by itself: the page puts the answer into the live clip. `seen` is the code that the ids in `edits` are from, when someone has changed it since.                                                                        |
| `POST /copy`                               | Takes `{ scene, source, ids, into, aside }`: elements of a scene's code, the code they go into, and edits to them first. Answers `{ imports, elements }`, with what to insert and the new ids. It changes nothing by itself.                                                                                                                                          |
| `POST /left`                               | Takes `{ path, update, words }` from a page that is being left, and puts them into the live clip as the person's: a Yjs update in base64 with changes that the engine had not confirmed, and then `{ scene, seen, edits }` for each text that is being typed, where the mark of the code can stand for a long `seen`. A change that did arrive changes nothing twice. |
| `GET /questions?path=`                     | How each thread that waits for Claude stands: `waiting`, `seen` or `away`, by its id.                                                                                                                                                                                                                                                                                 |
| `POST /rows`                               | Takes `{ file, text, changes }` and answers `{ text, columns, cells, source }`, with the changes made in `text`. `newer` is what the workbook has now, and `lost` why it cannot be read. It changes nothing by itself.                                                                                                                                                |
| `GET /findings?path=&drawn=`               | What needs a look: `{ kind, scene, element, at, message }` for each. With `drawn=true` also what only shows once the scenes are drawn.                                                                                                                                                                                                                                |
| `GET /media?path=&src=`                    | A picture of the clip.                                                                                                                                                                                                                                                                                                                                                |
| `POST /media?path=&name=`                  | Takes a file as its body, puts it into the clip, and answers what it is: `{ file, kind, width, height, seconds, sound, bytes, version }`.                                                                                                                                                                                                                             |
| `GET /media/all?path=`                     | Every video and picture of the clip, as `{ media }`.                                                                                                                                                                                                                                                                                                                  |
| `GET /film?path=&src=`                     | The preview's copy of a video, or 202 with `{ done }` while it is made.                                                                                                                                                                                                                                                                                               |
| `POST /captions/read?path=`                | Takes the bytes of an SRT or WebVTT file, and answers `{ cues }`, scene by scene.                                                                                                                                                                                                                                                                                     |
| `GET /captions/file?path=&language=&kind=` | The captions as a file, `srt` or `vtt`.                                                                                                                                                                                                                                                                                                                               |
| `GET /card?path=&scene=`                   | A scene's picture as a PNG, `at` a time or when everything has arrived. Empty (204) when the scene cannot be drawn.                                                                                                                                                                                                                                                   |
| `POST /sound`                              | Takes `{ path, clip, timelines }`, the clip as the page has it, and mixes its sounds. Answers `{ key, problems, recordings, lengths }`: what to fetch the sound by, or null when nothing sounds, what does not play, how loud each recording is over time, and how long each effect rings.                                                                            |
| `GET /sound/file?key=`                     | That sound, as a WAV file.                                                                                                                                                                                                                                                                                                                                            |
| `POST /take?path=&name=`                   | Takes the bytes of a recording and keeps them in the clip's `media/` folder. Answers `{ src, recording, generated }`, the last whether an AI voice made it.                                                                                                                                                                                                           |
| `GET /speech?path=`                        | The models with their size, licence and files, which are here, and whether an AI voice may speak in the clip.                                                                                                                                                                                                                                                         |
| `POST /speech/model`                       | Takes `{ model }` and downloads it, after the person agreed. Answers `{ id }`.                                                                                                                                                                                                                                                                                        |
| `PUT /speech/model`                        | Takes a file of a model that the person brings, as its body. Answers `{ model, here }`.                                                                                                                                                                                                                                                                               |
| `DELETE /speech/model`                     | Takes `{ model }` and deletes it from this machine.                                                                                                                                                                                                                                                                                                                   |
| `POST /speech/listen`                      | Takes `{ path, scene, src }` and writes captions of what is said. Answers `{ id }`, or `{ needs }` with the model that is not here.                                                                                                                                                                                                                                   |
| `POST /speech/speak`                       | Takes `{ path, scenes }` and has the script read aloud. Answers the same.                                                                                                                                                                                                                                                                                             |
| `GET /speech/task?id=`                     | How far it is: `{ done }`, with `result`, `problem` or `stopped` at the end. It changes nothing by itself.                                                                                                                                                                                                                                                            |
| `POST /speech/stop`                        | Takes `{ id }`.                                                                                                                                                                                                                                                                                                                                                       |
| `POST /export`                             | Takes `{ path, format, scene, from, to, at, height, fps, clear, silent, captions, language, shape, fill }`, of which only `path` is needed, and answers `{ id }`. `captions` is `picture`, `srt` or `vtt`.                                                                                                                                                            |
| `POST /export/cost`                        | Takes the same, and answers `{ seconds, frames, takes }`: how long it plays, and about how many seconds it takes to make.                                                                                                                                                                                                                                             |
| `POST /export/check`                       | Takes the same, and answers what `check` finds in that part: `{ problems, findings }`. With `drawn` also what only shows once its scenes are drawn.                                                                                                                                                                                                                   |
| `GET /export?id=`                          | How far it is: `{ done, total }`, with `film` or `problem` at the end.                                                                                                                                                                                                                                                                                                |
| `POST /export/stop`                        | Takes `{ id }`.                                                                                                                                                                                                                                                                                                                                                       |
| `GET /export/file?id=`                     | The file, or a folder as a zip file.                                                                                                                                                                                                                                                                                                                                  |
| `POST /publish`                            | Takes `{ path }`, starts a published version of the clip, and answers `{ id }`.                                                                                                                                                                                                                                                                                       |
| `GET /publish?id=`                         | How far it is: `{ done, total }`, with `made` or `problem` at the end.                                                                                                                                                                                                                                                                                                |
| `POST /publish/stop`                       | Takes `{ id }`.                                                                                                                                                                                                                                                                                                                                                       |
| `GET /published?path=`                     | The clip's versions, newest first, and whether it has `changed` since. That is null when it cannot be drawn.                                                                                                                                                                                                                                                          |
| `GET /published/file?path=&version=&file=` | A file of a version, or the part that a `Range` header asks for. The pages of the other canvases load it too.                                                                                                                                                                                                                                                         |
| `GET /decks`                               | The decks in the project.                                                                                                                                                                                                                                                                                                                                             |
| `POST /decks`                              | Takes `{ path }`, makes a clip of that deck, and answers `{ path, notes }`.                                                                                                                                                                                                                                                                                           |
| `GET /suggestions?path=`                   | What each open suggestion makes of the clip as it is: `{ order, each, all }`. `each` has by id its `scenes`, the `words` that differ, the `ids` that change, and `set`, the values to put into a copy of the live clip, or the `problem` why it cannot be accepted. `all` is the `set` of every one together.                                                         |
| `POST /suggestions`                        | Takes `{ path, ids, accept }`, as the person, in one step of undo. Answers `{ done, left }`, with why by id for those that could not be.                                                                                                                                                                                                                              |
| `GET /me`                                  | What the person is called in git, as `{ name }`, for their comments.                                                                                                                                                                                                                                                                                                  |
| `GET /history?path=`                       | How many steps the clip in that folder can undo and redo, as `{ undo, redo }`.                                                                                                                                                                                                                                                                                        |
| `POST /undo`, `POST /redo`                 | Takes `{ path }`. Answers `{ taken, left }`: whose step it was (`person`, `claude` or `files`) with the scenes it touched, or null, and the counts after.                                                                                                                                                                                                             |

## Which kit a clip is shown with

A clip names a kit by its id. The project's settings in `.canvas/config.json` win when they lock the
project to one. When a kit is not installed or cannot be used, the clip is shown with the starter kit,
and the outline says why.

## Packaging

`scripts/assemble-plugin.mjs` puts the installable tree together: the plugin's files and the engine in
`scripts/`, never in a top-level `bin/` and never through Git LFS. The one tree is for both systems:
`motion-canvas-engine-linux` is the static binary for Linux (`x86_64-unknown-linux-musl`) and
`motion-canvas-engine.exe` the program for Windows (`x86_64-pc-windows-gnu`), which uses only libraries
that every Windows has. The plugin names `motion-canvas-engine`, which on Linux is a few lines of shell that
start the first, or say why none can run. On Windows, Claude Code starts the `.exe` beside it instead. The
canvases share this way of starting (`vendor/canvas-design/docs/PLUGIN.md`).

CI builds both on Linux, starts the first in a network namespace with only loopback, and runs
`claude plugin validate --strict` on the tree. `vendor/canvas-design/plugin/start-check.mjs` then starts
Claude Code with the plugin, on Linux and on Windows, and checks that the engine connects and the start-up check answers. The
tests are built on Linux for Windows too, and run there.

To build for Windows on Linux, install mingw-w64 (`gcc-mingw-w64-x86-64`) and run
`rustup target add x86_64-pc-windows-gnu`.

## Releasing

`.github/workflows/release.yml` is started by hand on main. It runs all checks, stamps the number of the run as the last
part of the version, and installs, uses, updates and removes what was built, in an empty home folder on Linux and on
Windows (`node scripts/plugin.mjs check`). With "publish" ticked, the plugin then becomes the next commit of the `release`
branch. People install it from [canvas-suite](https://github.com/ryantsullivan/canvas-suite), which leads to that
branch, so there is no marketplace file here.

A release also needs somebody to have held the README against the plugin since it last changed:
`node scripts/plugin.mjs readme` says how, and the note is in `docs/readme-review.json`. It stops on a security notice
for a part that is built in, unless `accepted` in `scripts/plugin.mjs` says why that one does not matter.

CI builds the programs without the folders of its own machine (`--remap-path-prefix`), which can have a person's name
in them, and the assembling fails when one is left.

## When CI runs what

Every push to a pull request runs the quick checks. The slow ones, which are the Rust tests, the browser tests, the
builds and Windows, wait for the label "ready to merge", and run again on each push after that. So put the label on
once, when the review is done and main has just been merged into the branch. The first job stops the run when main has
commits that the branch lacks.

`scripts/needed-checks.mjs` leaves out what has passed: a commit with the same files as one that passed, which is what
a squash merge puts on main, and one that differs from it only in words (`docs/`, `site/`, the README and its
pictures). The job
"Everything passed" is red until all checks have passed on that version, also while the slow ones wait. Merge only
when it is green.

## What CI holds the repository to

- **Names.** `node scripts/plugin.mjs names`, shared with the other canvases, fails when a file, a commit message, a
  branch or a pull request names a company, a brand or a work environment. The names are in the secret
  `FORBIDDEN_TERMS` and never in the repository, not even as hashes, since those of short names can be guessed.
  On GitHub it fails without that list too, but for a pull request from a fork, which gets no secrets: run it
  yourself before you merge one.
- **Licences.** `scripts/check-licences.mjs` fails on a dependency whose licence does not allow it to
  ship, and keeps the list in `docs/LICENCES.md`. `node scripts/plugin.mjs notices` writes their texts to
  `THIRD-PARTY-NOTICES.txt`, which ships with the plugin, and CI fails when it is out of date.
