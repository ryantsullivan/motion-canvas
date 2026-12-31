# Decisions log

Defaults chosen while building, without stopping to ask, so they can be revisited.

- 2026-12-22: The starter kit has the same id, tokens and fonts as the one in design-canvas, without
  its components, so clips and designs that name no kit look alike.
- 2026-12-30: The names that must stay out of the repository come from the variable `FORBIDDEN_TERMS`, a secret on
  GitHub, as in design-canvas. Hashes of short names can be guessed, so they are not kept here either.
- 2026-12-22: The start-up check asks ffmpeg for its encoders and only looks for Chromium on the disk.
  Starting a browser in each session would cost more than the answer is worth.
- 2026-12-22: What the machine lacks is told to Claude and not shown to the person at each start. Only
  an incomplete install is shown.
- 2026-12-22: MPL-2.0 is an allowed licence. It asks for the source of files that were changed, and
  dependencies are used as they come.
- 2026-12-22: A change of the files on disk is a step on the undo stack, because Claude's own edit tools
  and git change clips that way too.
- 2026-12-22: Undo takes back the latest step whoever made it, as the plan asks. The shared document
  library's own undo follows one author, so the stack is ours and keeps the values before and after.
- 2026-12-22: Where the same thing changed on the canvas and on disk, the disk wins. The files are the
  source, and undo brings the other side back.
- 2026-12-22: Lengths are whole milliseconds, so adding scenes up never drifts and 30 and 60 frames a
  second agree.
- 2026-12-22: Opening a clip makes its `scenes/`, `captions/` and `data/` folders, since only a folder
  that is there can be watched.
- 2026-12-22: `new_clip` adds a `.gitignore` for `build/`, so exports stay out of git.
- 2026-12-22: Comments will be files of their own beside `clip.json`, as in design-canvas, and are not
  on the undo stack.
- 2026-12-22: Making a clip where a deleted one is still open starts it afresh in the same document. The
  engine does not follow the new folder until it restarts, so an open page sees edits on disk only after
  the next tool call or save. Following it again is a change for canvas-design.
- 2026-12-22: A sound can count its time from an element's arrival or leaving, so it stays with the
  element when its timing changes. Music plays to the end of the clip unless it says how long.
- 2026-12-22: Clips are mixed to -16 LUFS, which is what phones and video sites play at.
- 2026-12-22: The live clip holds a timeline's numbers as its file does, to the millisecond and four
  decimals, so a drag with more decimals is not taken for a change on disk after it is saved.
- 2026-12-22: Formatting is checked with `cargo fmt --check` and not `--all`, which would also format the
  vendored crates.
- 2026-12-22: Scenes draw SVG and not HTML. The engine draws SVG to frames by itself, and HTML would need a
  browser for each export.
- 2026-12-22: Undo stays one stack for both authors on the canvas, as the plan asks, where the shared UX
  standard (C6) gives Claude's changes their own. The page says so when a step was Claude's.
- 2026-12-22: Picking a scene shows the moment when everything in it has arrived, and playing then starts at
  its beginning. At its first moment most scenes are empty.
- 2026-12-22: The timeline always fits the window: the whole clip on one line, and one scene in detail. There
  is no zoom, since scenes are a few seconds long.
- 2026-12-22: A change by Claude is played once only when the person has done nothing for four seconds, looks at
  that scene, and has not asked for less motion.
- 2026-12-22: Exports are named after the clip's title and replace the last one of the same scene. They are
  made again in seconds, and git does not keep them.
- 2026-12-22: Dragging things to another place on the scene, copying elements, comments, sound and imports of
  data wait for later phases.
- 2026-12-22: One plugin holds the engines for Linux and for Windows, since a plugin's configuration
  cannot name a different program for each system. It is about 13 MB more to install.
- 2026-12-22: The program for Windows is built on Linux with mingw, so that one CI job makes the whole
  plugin and Windows runners, which cost more, only run it.
- 2026-12-22: Hooks start the engine directly and not through a shell script, because a Windows PC may have
  no `sh`. When the engine is missing, Claude Code itself says that it could not start.
- 2026-12-22: On Windows, a browser on `PATH` comes first, then Chrome, then Edge, then Playwright's.
- 2026-12-23: Comments and suggestions are files in the clip's own folder and not in `.canvas/`, so they are
  copied, moved and reviewed with the clip.
- 2026-12-23: A comment is on a stretch of time of one scene, and on elements when some are picked. The
  stretch follows the first element when its timing changes.
- 2026-12-23: Claude's changes are made at once until the person has changed the clip themselves, which
  `touched` in `clip.json` remembers. After that they are suggestions, except when they only add something.
  Clips in review need a decision for each change, and a first draft does not.
- 2026-12-23: Comments are not steps of undo. Accepting or rejecting a suggestion is.
- 2026-12-23: A suggestion never shows by itself. Its bars and words stand beside what is there until the
  person looks at it, and while the suggested version shows, the clip cannot be edited.
- 2026-12-23: While a suggestion shows, `[` and `]` go to the one before and after, and `Ctrl Backspace`
  rejects it. At other times they keep what they do for elements and scenes.
- 2026-12-23: Words count as too brief when they can be read for less than 0.4 seconds and 0.3 more for each
  word.
- 2026-12-23: A video is described by pieces on the track of its element and not by a cue in `audio`, so that a
  trim or a split is one change for picture and sound, and moves with the scene.
- 2026-12-23: Captions are kept by scene in JSON, and SRT and WebVTT are only read and written. Their times count
  from the start of the clip, so every change of a scene's length would have made them wrong.
- 2026-12-23: The limits are 10 minutes a video, an hour and 40 videos in a clip, and 2 GB a file. They are there
  to catch a mistake, and not to hold people back.
- 2026-12-23: The preview plays small copies of videos, made once with ffmpeg. Browsers do not read every MOV, and
  jump slowly in files whose key frames are far apart.
- 2026-12-23: A file dropped on the scene goes into it, and one dropped anywhere else gets a scene of its own.
- 2026-12-23: Deleting a part of a video leaves the gap, so that nothing after it moves unasked. "Close the gap" is
  beside it in the menu.
- 2026-12-23: Captions show in the preview and are drawn into an export unless the person chooses otherwise, so
  that the video is what they saw.
  Since 2026-12-23 the search is the one in canvas-motion, which every canvas shares.
- 2026-12-23: The plugin starts the shared `engine.sh` of canvas-design on Linux, which says why when no
  engine can run. Windows still starts the `.exe` beside it, with no shell.
- 2026-12-23: What is said aloud is in `script.md`, under the scene's id, and a card's `words` is only the
  point of the scene. A card has to be short to be read at a glance, and narration rarely is. The id stays
  when a scene is renamed.
- 2026-12-23: Moving a scene does not reorder `script.md`, so that a move never collides with somebody who
  types in it. The script view and "Copy script" have the order in which the scenes play.
- 2026-12-23: A clip opens as a storyboard until something in it is drawn, and on its scenes after that. A
  view never changes by itself while the clip is open.
- 2026-12-23: Two scenes can be merged unless both are drawn, since nothing can join two drawings well. The
  drawing that is there stays, and so do the words, the narration and the sounds of both.
- 2026-12-23: Narration is taken to need a second for every 2.5 words, a calm pace. It is only an estimate,
  and the canvas says "about".
- 2026-12-23: Templates are finished clips with made-up companies and figures, not frames with gaps to fill
  in. A person sees what a good one looks like, and changes it. So that no made-up figure is taken for a real
  one, the clip keeps the versions of what its template made up, and `check` names what still matches. A
  later release can change a template without losing that.
- 2026-12-23: Templates are 16:9 only. A scene is drawn for its frame, and one that is only squeezed into
  another shape looks unfinished.
- 2026-12-23: Templates have no sounds, so that a new clip is never loud before somebody asked for it.
- 2026-12-23: A chart is one element with one track, and not one for each bar, so that new rows need no new
  timing. The preset `build` brings its parts, and `--state` and `--pick` are its properties.
- 2026-12-23: Charts are named by the file of their rows and not by an import, so that Claude and the page can
  read and change which rows a chart has without running its code.
- 2026-12-23: The check takes a number as backed when it is in a row or follows from rows in one step: a total,
  an average, a share, a difference or a change in percent. Years, times, dates and words below ten are not
  checked. Without any rows in the clip there is nothing to check against.
- 2026-12-23: A clip keeps its own copy of a workbook's range. It says when there are newer numbers and waits
  for the person, so a finished clip never changes by itself.
- 2026-12-23: A diagram takes the colours of the clip. Only shapes, lines and words of its file are drawn, and
  the tool says what was left out.
- 2026-12-23: Rows from JSON files can be seen and not changed in the grid, since a file can hold more than the
  grid shows.
- 2026-12-23: The check looks at a scene once, when everything in it has arrived. Words count as too small under
  24 pixels in a frame 1080 high, and as too faint under a contrast of 3 to 1, which WCAG asks of large words.
  Over a photo or a gradient it says nothing about contrast, and while a camera is near something nothing about
  size or the edges. The page shows what it knows at once first, and these marks when the scenes are drawn.
- 2026-12-23: A color outside the kit is told and not refused. A logo or a photo can need one.
- 2026-12-23: The preview plays the track that the engine mixes, and does not mix in the browser. What is
  heard is then exactly what is exported, and a change is heard a moment later.
- 2026-12-23: A take is kept as a WAV file with one channel, though the browser records something smaller. It is
  the same from every browser, and the engine reads Opus only about six times as fast as it plays.
- 2026-12-23: A new take replaces the narration of the scenes that it has words for. The files of earlier takes
  stay, so that undo always finds them.
- 2026-12-23: Narration is cut in the quietest moment near the change of scene, and each scene gets its own part
  of the one file. So a scene that is moved, or left out, takes its words with it.
- 2026-12-23: An uploaded recording plays as one piece from the playhead. It is not cut into scenes, because
  nothing says where they change.
- 2026-12-23: Speech is written down on this machine, by Whisper in the engine. Its base model is asked for first:
  77 MB against 249 MB for the small one, which is used when it is here.
- 2026-12-23: When the language is in doubt, the first words are written down in up to three languages, and the
  one that Whisper is surest of stays. Accented English was often taken for another language. It costs a few
  seconds once for each recording.
- 2026-12-23: The published file of the AI voice has one step that rten cannot read. The engine puts two plain steps
  in its place when it loads the file, so the file on the disk stays as published and keeps its checksum.
- 2026-12-28: The AI voice had a faint ringing at 4,800 and 9,600 Hz. Most of it came from a comparison in the
  published file that leaves zero out, so the engine corrects that as it loads the file. A narrow filter takes out
  the rest, about 20 Hz at each tone.
- 2026-12-23: A model is downloaded only after a yes that names its size, where it comes from and its licence. It
  is kept once for all projects, and a file with another checksum is not used. Without a way to download, the
  person can bring the files. The plugin's manifest names the one host, huggingface.co.
- 2026-12-23: The screen and the camera are recorded as two files, so that the camera can still be moved, made
  larger or left out.
- 2026-12-23: A recording ends after five minutes. The clip can have more than one.
- 2026-12-23: The background is blurred in the browser with a model that is part of the page. When the blur stops
  working the camera goes off, so that nobody is shown with a clear background by mistake. Browsers without the
  parts that it needs, which are all but those built on Chromium, say so.
- 2026-12-23: Captions of a recording take the place of those that were there while it plays, and of no others.
- 2026-12-23: The AI voice is off, and only a kit turns it on, so that an organization decides it once and not each
  person. While it speaks the picture says so, and there is no switch for that.
- 2026-12-23: A GIF starts at 540 lines and 20 frames a second, because it is many times larger than a video
  of the same clip.
- 2026-12-23: The background stays unless a clear one is asked for, also in MOV and WebM. A clip looks wrong
  without it more often than not.
- 2026-12-23: An export of a part cuts sound and scenes exactly there, and has the times in its name, so that it
  does not replace the export of the whole clip.
- 2026-12-23: The single web page keeps its sound as MP3, which every browser plays and is small. Without that
  in ffmpeg it is AAC, and without ffmpeg WAV.
- 2026-12-23: What is changed in the single web page stays in the copy that is saved there. Brought into the clip,
  it is a comment that lists the changes, so that the person decides and nothing of theirs is written over.
- 2026-12-23: An exported web page starts without the comments of the clip, since it goes to people outside the
  project. Comments that come back from one never ask Claude for anything, whatever they say.
- 2026-12-23: In another shape, an export shows all of the picture with the clip's background around it. Filling
  the frame cuts words off, so that is for the person to choose. Scenes are not laid out again by an export.
- 2026-12-23: What the check finds is shown before an export and never stops it. The person may know better.
- 2026-12-23: An edit list is a folder with one film for each scene, so that a video editor can move and trim
  scenes. MOV keeps a clear background and loses nothing.
- 2026-12-23: A Lottie file is made from the shapes of every frame and not from the code, so that anything a
  scene does comes along. Words become outlines, which look the same without the fonts.
- 2026-12-23: A clip that a Lottie file cannot show in full is refused, with what stands in the way, and not
  written without it.
- 2026-12-23: Published versions are numbered folders in the clip's folder and go into git, so a doc that shows
  one still does on another machine and years later. A version is a few megabytes. Nothing deletes old ones.
- 2026-12-23: Publishing a clip that has not changed makes no new version, so nobody is offered an update that
  looks the same.
- 2026-12-23: A published clip has a WebM beside the MP4, since a browser without the MP4's codec would show
  only the poster. It takes about twice as long to make.
- 2026-12-23: A page loads a published video in parts of at most 4 MB, so a long one never fills the memory.
- 2026-12-23: Importing a deck makes a new clip that does not follow the deck. The slides are pictures at twice
  the size of the frame, since a camera may go closer. Their words cannot be typed over in the clip.
- 2026-12-23: A slide is up as long as its notes take to say, or five seconds without notes. Slides that the
  deck skips become hidden scenes.
- 2026-12-23: The words of a deck are read from its folder and not asked of its canvas, so an import gives a
  storyboard with narration also where the deck canvas is not installed. Of a slide's HTML only the title is
  read, by a small reader that passes over what it does not know.
- 2026-12-23: A drag on the scene shows by moving the picture, and the code is written once, when it is let go. A
  place that the code works out is refused with a sentence, and never replaced by a number.
- 2026-12-23: With something picked, the arrow keys move it, as in other editors, and `,` and `.` step the playhead.
- 2026-12-23: What is copied carries its code, its motion and its rows. Its pictures and videos stay in their clip,
  so pasting into a clip that lacks them says which step is missing.
- 2026-12-23: Export starts at once when it takes less than a minute and the check finds nothing. Otherwise the
  dialog comes first.
- 2026-12-23: A deleted clip moves to the state folder of the project, where undo finds it.
- 2026-12-23: A new chart has made-up rows, and says so, because an empty chart shows nothing to change.
- 2026-12-23: SVG breaks no lines, so a further line of a text is a `tspan` with its own `x` and a `dy` of 1.2em. A
  line that gets too wide is broken where it is typed and stays so, so that a frame looks the same everywhere.
- 2026-12-23: Words are saved at each pause while they are typed, and each pause ends a step of undo.
- 2026-12-23: A press on the background picks nothing, as an empty place would. Two presses pick it.
- 2026-12-23: Another shape changes the frame and moves nothing, since what fits is a matter of design. A question
  to Claude is ready to send, and is not sent by itself.
- 2026-12-23: One undo for the person and Claude, though the shared standard has one for each (C6), as the plan of
  this canvas settles it. Each step says who made it.
- 2026-12-23: Captions have one look for the whole clip, `captionLook`, since captions that jump about are harder to
  read. Size, place, color and what is behind them are all there is. A band goes from edge to edge, since the
  renderer cannot say how wide words are.
- 2026-12-23: The plugin ships open fonts for other scripts, symbols and emoji, about 18 MB, since a kit's fonts
  rarely have them and a clip has to look the same everywhere. Letters that not even those have are pointed out
  while the person works and before an export. The browser would draw them with a font of the machine.
- 2026-12-23: A pasted table that has names for its columns takes the place of all rows when it is pasted into the
  first cell. Pasted anywhere else, it fills the cells from there on.
- 2026-12-23: The frames on a video's bar are read by the page from the copy that it plays, so nothing more is stored.
- 2026-12-23: Enter begins a new line while words are typed on the scene, as in other editors, and Escape or a press
  elsewhere ends it. It used to end the typing, and people lost words that way.
- 2026-12-23: Something that already goes from place to place gets a point where it is dragged to at the time that
  is shown. Anything else moves as a whole, since most drags are meant that way. A note offers the other one.
- 2026-12-23: In a transition the scene before stands still at its last frame. No length changes, so sounds, captions
  and comments stay where they are, and one scene is drawn at a time.
- 2026-12-23: A Lottie file and an edit list have a cut where a scene fades, slides or wipes in, and the export says
  so.
- 2026-12-23: The person can say that a number is right without a row, in `knownNumbers`. Claude has no tool for it,
  since the check is there for the numbers that Claude makes up.
- 2026-12-23: Music plays as soon as it is chosen, since hearing it is how people choose.
- 2026-12-23: Words typed beside the scene show in it at once and are saved at each pause, as those typed on it are.
  Escape leaves the field and keeps them, and undo takes them back.
- 2026-12-23: The place and size of a text are worked out from its font and not read from the screen, where they are
  rounded to pixels and so differ from one window to another.
- 2026-12-23: "Merge with next" can be pressed for two scenes that both have a drawing, and says why they stay two. A
  dimmed button does not say so.
- 2026-12-23: Words in every field are saved at each pause, and at the latest after two seconds. Escape keeps longer
  text and gives a short field, such as a name, back as it was. Numbers and cells of a table are taken when the
  field is left, since half a number means nothing, and the page says "Saving" until then.
- 2026-12-23: A comment that is typed and not sent stays in this browser until the clip is opened again.
- 2026-12-23: How something is turned is a keyframe at the start of its track, `"rotate": [[0, 15]]`, since that works
  for everything on a scene, whatever its code is.
- 2026-12-23: A crop is a box of another shape that a photo or a video fills. The file is never changed. Which part
  shows is one of three, since the box and its corner handles do the rest.
- 2026-12-23: Things are not grouped by hand, and a video is not played faster or slower. Several that are picked
  move, grow and line up as one, and Claude can put them in a group in the code. Another speed would need the sound
  to be stretched as well, and nothing asks for it yet.
- 2026-12-23: That a suggestion waits shows beside the buttons that play the clip, so that the scene does not get
  smaller while someone works on it.
- 2026-12-28: Words in a field are saved at each pause, and at the latest after two seconds. Escape keeps longer text
  and gives a short field, such as a name, back as it was. Numbers, cells of a table, and the words of an element
  beside the scene are taken when the field is left, and the page says "Saving" until then.
- 2026-12-28: "All files" leads to the shared page of every file in the project. The templates and the import of a deck
  stay on the canvas's own page, which an empty clip and the command menu lead to.
- 2026-12-28: A copy of a clip leaves out its exports, its published versions, and the comments and suggestions on it.
- 2026-12-28: While a video is being made, the page behind the dialog is dimmed and not blurred. Each step of the
  progress bar blurred the whole page again, which on a machine without a graphics card took one processor.
- 2026-12-28: The browser tests let the engine stop by itself, as Claude Code does. Killed on Windows, it left behind
  what it had started, which kept folders locked and the machine busy. The Windows job also turns off the upkeep
  that Windows does by itself.
- 2026-12-28: While the clip's files cannot be written the page says "Not saved" and why. The person can ask Claude
  to repair the damaged file, or save the open clip over it, which keeps the damaged one as `clip.damaged.json`.
- 2026-12-28: A group is a `<g>` around things that stand side by side in the code, where the front one of them lay.
  Taken apart, its parts stay where they are, and its own motion goes. One that gives its parts their colors or
  letters stays a group, since they would lose them, and the page says so.
- 2026-12-28: The starter kit's charts have no orange, which looked like Claude's clay: gold is second, green fifth.
- 2026-12-28: What is turned by hand is turned for all of its time. Something that turns while the scene plays has no
  handle for it, since it is not plain which of its turns is meant. A turned group turns around its middle, so it can
  shift a little when a part of it gets larger, which the drag already shows. A turned chart
  keeps its shape in the hand, and its fields change one side.
- 2026-12-28: The number of a step at the start of a text, as in "2. Get a code", is no amount that has to be in the rows.
- 2026-12-29: Slow checks run once, for a pull request that is ready, and not again on main. The price is that a new
  pull request builds with an empty cache, about 25 minutes more, since GitHub shares caches only from main. A run on
  main after each merge took longer than that.
- 2026-12-29: The top bar is the shared one of all canvases. The three views are the clip's own place in it, Present
  plays the clip on the whole screen, and Export is one menu whose first entry is what a press on the button did.
- 2026-12-29: Suggestions have the keys that every canvas has, which also work while words are typed. The older ones
  (`Alt C`, `Shift S`, `[`, `]`, `Ctrl Enter`, `Ctrl Backspace`) go on working where they did.
- 2026-12-29: A drawing that scenes share has no elements of its own on the canvas. Picking, timing and typing would
  change it in every scene at once, which a person who moves one thing does not expect.
- 2026-12-29: `check` lets a scene stand still for 1.25 seconds after its words are read, and the last one for 2. Its labels
  count as words, for 3 seconds at most. The clip's first frame has to show something, since many places show it
  before the clip plays. A later scene may be empty for 0.4 seconds.
- 2026-12-29: A clip without a brand kit can have colors of its own, and Claude is asked to choose them, since clips
  that all have the starter kit's look are forgotten. They are in `clip.json` by name and not in the scenes, so
  that one change reaches every scene. With a brand kit `new_clip` and `edit_clip` refuse them.
- 2026-12-30: An empty clip asks for a brief, and sends it as a comment on the clip, so that the answer, the question that
  Claude may have and the state of it are where all others are. Claude picks what the brief leaves out and does not ask
  first, since the person may have left the page.
- 2026-12-30: A comment that asks for something where nothing is drawn yet is answered at once, and not with a
  suggestion: there is nothing to compare it with. Scenes added to a clip that has some are still suggested.
- 2026-12-30: A first cut has quiet music and a few effects unless the person wants silence. They can be muted with one
  click, and a clip without any sounds unfinished.
- 2026-12-30: The product says AI where it said Claude, as the owner chose. Claude Code keeps its name, since it is the app.
  The files keep `claude` and `toClaude`, since a new spelling would shut older clips and older canvases out. The page
  shows an older author as AI and takes `@claude` as well as `@ai`. Parts from canvas-design change there.
- 2026-12-30: What is copied into another clip brings the colors of its own that it is drawn in, but never one that the
  other clip or its kit has a color for by that name. It takes on the look that is there.
- 2026-12-30: The shared scripts of canvas-design check the evals and fetch the shared parts. `assemble-plugin.mjs` stays here,
  since it also checks the templates, the hosts that are reached and the links of the README.
- 2026-12-31: Names that must stay out are looked for with the shared script too, now that it reads a list of hashes.
  `scripts/names.test.mjs` plants made-up ones to prove it.
- 2026-12-31: `check` says when words are less than 40 pixels of 1080 from the edge, though 120 are asked for: what is
  between the two is a matter of taste. It says that a scene is slow when a frame takes one processor more than 0.3
  seconds and its export more than 20. That is measured, so it differs between machines, and most scenes are far from it.
- 2026-12-31: `CountUp` stays a line of text without a box, since the page moves and resizes it as one. `check` and
  `bind_data` say so when it gets a `width`, a `height` or a `color`, which it would leave out without a word.
- 2026-12-31: A release runs every check again and ships what that run built, instead of an artifact of an earlier one, so
  that what people get is what passed. It takes over an hour, and costs nothing in a public repository. The version ends
  with the number of the run. Lines M1 and M3 of the parity list do not hold it, since their evals need a model.
