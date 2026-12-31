# motion-canvas

Make short animated explainers, moving charts and walkthroughs together with AI. motion-canvas is a
plugin for Claude Code. You and the AI work on the same clip at the same time: you in the browser, the AI
through its tools. A clip is a folder of plain files in your repository, and it exports as a video, a GIF, a web page and more.

It is for people who have a point to make and no wish to learn a video editor.

This plugin is not related to [Motion Canvas](https://github.com/motion-canvas/motion-canvas), the library for
programming animations in TypeScript.

![A clip in the canvas: its scenes on the left, a bar chart in the preview, the timing of the chosen bar on the right, and the timeline below](assets/readme/canvas.png)

## Install

There is no packaged release yet, so you build the plugin once from its source. You need Rust (stable),
Node.js 22.18 or later and pnpm.

```sh
git clone https://github.com/ryantsullivan/motion-canvas.git
cd motion-canvas
cargo build --locked --release -p motion-canvas
pnpm install && pnpm build
# On Windows, the program's name in the next line ends in .exe
node scripts/assemble-plugin.mjs --engine target/release/motion-canvas-engine --web canvas/dist
```

The plugin is now in `out/plugin`. Start Claude Code with it, in the project you want to work in. The path
is right when you cloned into your home folder:

```sh
claude --plugin-dir ~/motion-canvas/out/plugin
```

It runs on Linux and on Windows 10 or later, on 64-bit x86, and fetches nothing from the network when it
runs, but for a speech model if you agree to that. On Windows it needs neither WSL nor Git Bash.

Exports and videos need [ffmpeg](https://ffmpeg.org) on your machine. On Windows, `winget install Gyan.FFmpeg`
installs it. Then open a new window and start Claude Code again.

## Your first clip

1. Ask for one: `/motion-canvas:new why new starters should get access on day one, 20 seconds, for team leads`.
   The AI asks who watches, where it plays or how long it should be when you have not said so.
2. Open the link that the AI gives you. The storyboard is there at once: one card for each scene. Change
   the cards while the AI draws them one after another.
3. Choose Scenes at the top, and press Space to play it.
4. Double-click any words to change them, or drag a bar on the timeline to change when something happens.
5. Tell the AI in the chat what else should be different, such as "make the last bar arrive on its own".
6. Press Export and choose "Export a video". A short clip is made at once, as an MP4.

The AI can start from one line, or from a file in your project: a document, a set of notes or a table of
numbers.

You can also begin on the canvas. "All files", at the top left, lists every clip of the project beside your
other files, and makes a new one from a title. The new clip asks what it is about, who watches, where it plays
and how long it should be. Add files to work from if you have them, and choose **Draft the clip**. The AI then
draws every scene, and they appear one after another. You can begin by hand there too: add a scene, bring in
videos or photos, record your screen, or start from a template.

![An empty clip asks what it is about, who watches, where it plays and how long it should be, with a button to draft it and the ways to begin by hand below](assets/readme/brief.png)

On All files you can also rename, duplicate and delete clips, with undo.

- **Start from files**, beside **New clip** on All files, gives files to the AI to work from: drop them in the form, choose them, or name
  where they are in the project. The AI then makes a first version from them.
- **A question on All files** can be about any file or about none. The answer comes back on that page.
  When the AI is not listening, the page says so and keeps your words.
- **Waiting for you**, at the top of All files, leads to every file where the AI left a suggestion or an answer.

### Start from a template

An empty clip offers "Start from a template", or a deck where the project has one, and fills itself with the one you choose. For another
clip, choose "New clip, from a title, a template or a deck" in the command menu. There are six finished clips to start from: an explainer, an animated chart, a walkthrough, a title
card, a before and after, and a data story. Hold the pointer over one to step through its scenes. Choose one,
give it a title, and you have a copy in the colors of your brand. Its names and figures are made up. Change
them to yours, choose "Have it rewritten for you" as the copy opens, or ask for both at once in the chat: `/motion-canvas:new a data story from the numbers in sales.csv`.

![The page for a new clip: a field for its title, and six templates below it, each with its picture and length](assets/readme/templates.png)

## What it does

### Work with the AI on the same clips

What either of you changes shows for the other within a second. When the AI changes something, its scene
and its bars on the timeline are marked in plum for a moment, and the canvas plays the seconds that
changed, once, if you are not busy with something else.

There is one undo for both of you. Each thing you do is one step, with quick
changes to the same thing in a row taken together, and so is each change by the AI. `Ctrl Z`
takes back the last one, whoever made it, and says so when it was the AI's.

![The AI has changed when the bars arrive: they are marked in plum on the scene and on the timeline](assets/readme/ai.png)

### Plan it as a storyboard

The storyboard has the one thing the clip says at the top, and under it a card for each scene: what it says,
what it shows and how long it takes. Plan with it before anything is drawn. Type on a card to rewrite it,
drag cards to put them in another order, and press "Merge with next" to make one scene of two. Two scenes
that both have a drawing stay two, and the AI can make one of them. The top also says how far the scenes are
from the length you want.

The AI reads a card again before it draws the scene, so what you change there is what you get.
"Ask AI to draw all", or "the other" few, at the top, has every card without a drawing drawn, one after another.

![The storyboard: the claim and the brief at the top, and a card for each scene with its picture, its words and its length](assets/readme/storyboard.png)

### Write the script

The script has what is said aloud in each scene, beside its picture. It can start from the words on the
cards. For each scene it tells you about how long the words take to say, and when that is longer than the
scene, one press makes the scene long enough.

![The script: the narration of each scene beside its picture, with about how long it takes to say](assets/readme/script.png)

### Comment on a stretch of time

Drag along **Comments** on the timeline to say something about those seconds. Pick something in the scene
first, and the comment is about that, and moves with it when its timing changes. You can also comment on a
whole scene or the whole clip.

A comment goes to the AI, which answers in its thread and suggests a change. Under it stands whether the AI has
seen it. When the AI is not listening, it says that too, and keeps your question until it is. Take the tick from "Send to the AI"
to leave a note for people. A comment that says `@ai` goes to the AI all the same. Comments are kept in the clip's folder, so whoever has the repository has them too.

![A comment on two seconds of the title, with the AI's answer on the right and the comment's mark on the timeline](assets/readme/comments.png)

### Take a change or leave it

While the AI drafts, its changes are made at once. Once you have changed the clip yourself, the AI suggests, and
nothing in your clip moves until you say so. A dashed bar on the timeline shows when something would happen,
and new words show beside the old ones.

Press **Show it** under the scene to see the clip with the change. Go between before and after, or play both
side by side. Then accept it or reject it, one at a time or all at once. Undo takes back either.
**Review** at the top counts the suggestions and comments that are open and shows them on the right.

![A suggestion side by side with the scene as it is, a dashed bar on the timeline, and the buttons to accept or reject it](assets/readme/suggestion.png)

### Put things on a scene

Press **Insert** for a heading, text, a box, a circle, a line, an arrow, a chart, a video, a sound or a caption.
A new thing lands in the middle of the scene, or beside what is there, ready to be typed in or moved, and in the colors of your brand.

- **Drag** it to another place. It lines up with the edges and middles of what is there. Hold Shift to go
  straight, or Alt to go anywhere. The arrow keys move it by one, and with Shift by ten.
- **Something drawn from several parts**, such as a boat, is picked and moved as one. Double-click it, or
  press Enter, to go inside, and then a click picks one part. A part that the scene draws several times changes
  in all of them.
- **Turn** it by the round handle beside it. Hold Shift to go by steps of 15 degrees.
  What is turned is resized as
  anything else, and several things turn around their middle.
- **Group** what belongs together with `Ctrl G`, so that it moves, grows and arrives as one. `Ctrl Shift G` takes
  it apart again.
- **Pull a corner** to make it larger or smaller. Shift keeps its shape. **Pull a side** of a text to say how
  wide its lines may be, or of a photo or a video to crop it. "Shows" on the right then says which part of it is
  kept.
- **Turn it** by the number on the right. To have it turn while it is there, use "Add a change".
- **Pick several** with Shift, or everything with `Ctrl A`, and pull a corner to make them larger as one. Line
  them up or put the same room between them with the buttons on the right.
- **The small bar beside it** has its color, its size, how it arrives, a comment and a question to the AI. On the
  right is the rest: outline, corners, place, and what lies in front.
- **Copy, cut and paste** work as everywhere, from one scene or clip to another, with the motion and the
  numbers that belong to it. `Ctrl D` makes a second one. With nothing picked, they are for the whole scene.
  Text from elsewhere becomes a text on the scene that keeps its lines.

With nothing picked, the right side is about the scene: how long it plays, how it follows the one before, its
background color, and the shape of the clip. After you choose another shape, a question to the AI is ready to
send, to fit every scene to it. You can also press `Ctrl K` and type what you
want in your own words, such as "resize" or "background". What no command does, it offers to ask the AI.

A place or a color that the scene's code works out cannot be set by hand. The canvas
says so, and the AI can change it.

### Change words where they are

Double-click words on the scene and type over them. Only the frames that show those words change. Words
that come in pieces are changed on the right, piece by piece.

`Enter` begins another line, and a long line goes on in the next one by itself. What you type is saved as you
go. Press `Escape` or click elsewhere when you are done.

### Set when things happen

The timeline has the whole clip at the top and the scene you are in below it, with a bar for each thing in
it. The slope at the start of a bar is how it arrives, and one at the end is how it leaves.

- Drag a bar to move it in time, its ends to have it arrive or leave at another moment, and the end of a
  scene to make it longer. Things jump to the playhead and to each other. Hold Alt to stop that.
- Press `[` to have something arrive where the playhead is, and `]` to have it gone by then.
- On the right, choose how it arrives and leaves: fade, rise, slide, scale, grow, or drawing its lines.
- Hold Ctrl and turn the wheel over the timeline to zoom in, or press `=` and `-`. `0` shows the whole scene.
- Drag the upper edge of the timeline to make it higher, and double-click it to have it as it was.
- A diamond is a moment with a value: a place, a size, a color, or a number that counts up.
- **To have something go from place to place**, pick it and choose "Move across" under "Add a change". Then go to
  another time and drag it to where it is then. Its way shows as a dashed line, and you can drag the points on it.
- **Between two scenes** on the timeline is a small button for how the next one takes over: a cut, a crossfade, a
  slide, a wipe or a circle that opens. The video and the web page have it too. A Lottie file and an edit list have a cut there.
- Press **Present** at the top, or `F`, to watch the clip on the whole screen. Its controls show when you move the pointer,
  with a line to go to any time.

![A number on its way from 0 to 15, with its two moments on the timeline and on the right](assets/readme/timeline.png)

### Use your own videos and photos

Drop a video or a photo on the scene and it goes into that scene. Drop it anywhere else, or press the picture
button above the scenes, and it gets a scene of its own. Pasting works too. Videos can be MP4, MOV or WebM, and photos PNG,
JPEG, WebP, GIF or SVG.

- Its bar on the timeline shows its frames. Drag it to move it, and its ends to trim it. Press `S` to split it at the playhead.
  Your file never changes, and undo brings back everything you cut.
- On the right, choose where it is on the frame, whether it fills its place or shows whole, how loud it is, and
  whether its sound plays at all.
- A right-click has the rest: delete a part, close the gap before it, or make the scene as long as the video.

A video can be 10 minutes long, and a clip can have an hour of them.

### Record your screen and camera

Press `Shift V`, or the camera button above the scenes. Choose the screen, the camera or both, and your
microphone. Press Record, and after a count of three it records for up to five minutes. You get a scene of its
own with the screen in it and you in the corner. Both are ordinary videos of the clip, so you can trim them, and
move the camera or leave it out.

- **Blur the background** when the room behind you is nobody's business. That works in Chrome and Edge, and
  the picture never leaves your browser.
- **Write captions of what is said** is on. When you stop, the captions are written from your words.

![A recording under way: the shared screen with the person in the corner, the time, the microphone's level and a button to stop](assets/readme/record.png)

### Add captions

Press `Shift C` to add a caption where the playhead is, and type it. You can also bring in an SRT or VTT file, or
ask the AI to write the captions. What the AI writes is marked in plum until you change it or press "Looks
right". For a video or a recording in which somebody speaks, press "Write what is said". The first time, the canvas
asks whether it may download a speech model (77 MB). After that it works without a network, and
your recordings are never sent anywhere. Check names and numbers above all, since it can mishear them.

Under **Captions** on the right you choose how large they are, where they stand, their color and what is behind
them, for the whole clip. Double-click a caption in the picture to change its words.

Captions can be dragged and trimmed on the timeline, they move with their scene, and a clip can have
them in several languages. The script shows them too, under what is said in each scene.

![A video that is split in two on the timeline, and above it two captions in plum that the AI wrote and nobody has checked yet](assets/readme/video.png)

### Charts from your numbers

Give the AI a table, a CSV file or a range from a sheet-canvas workbook, and ask for the chart. The numbers
are kept as rows in the clip, and everything that shows them reads them there. Pick a chart, and its rows are
on the right: change a number, and the bar changes with it, and only in the frames that show it.

- Charts: bars, stacked bars, lines, areas, a waterfall, a donut, a number that counts up, a row of numbers, and
  a table. Each builds up part by part, and can change from one set of numbers to another.
- Paste a table from a spreadsheet into the first cell and it takes the place of the rows, with the names of its
  columns. Click a column's name to change it.
- "Kind" draws the same rows as bars, lines, an area, a ring or steps, and "Color" gives the chart a color of
  its own.
- "Points out" marks the one bar, line or slice that the scene is about.
- A number in your words that is in no row and does not follow from one is marked on the timeline. If it
  is right anyway, say so on the right, and the canvas asks no more.
- When a workbook has newer numbers than the clip, the chart says so. They change when you press "Update the
  numbers", and never by themselves.

![A bar chart that is picked: its rows are in a grid on the right, and one bar is pointed out](assets/readme/chart.png)

### Diagrams

The AI can place a diagram from a doc, a design or any SVG file on a scene. Its boxes come one after another, the
lines between them draw themselves, and the camera can go to one box and back. It takes the colors of your clip.

### Give it sound

Press Space and you hear the clip as its video will sound. The speaker button under the preview, or `M`,
turns that off for you alone.

- **Music and effects** are made by the plugin, so there is no file to find and no license to buy. Press
  "Sound" beside the timeline to add one: four styles of music, and six effects such as a tick as a number
  lands. Or ask the AI: "add calm music, and a tick when the number stops".
- **Music of your own** comes from a sound file. Choose "From a file" in the same menu, or drop the file on the
  canvas. It takes the place of the music that is there.
- **Each kind has a row** under the scenes, with a button that mutes it. Drag a sound to move it, or its ends
  to make it shorter. It stays with its scene when the scenes are put in another order.
- **Choose a sound** to set its volume, how it fades, and what it goes with on the right. One that goes with
  something in a scene moves when that does.
- Music goes down by itself while someone speaks.
- **The sound of your videos** is in it too. Set how loud each one is, or mute it, where you trim it.

![The rows of sound under the scenes, with the music picked and its volume and fades on the right](assets/readme/sound.png)

### Record the narration

Press "Record narration" beside the script, or in the "Sound" menu. The script scrolls past, scene by scene,
large enough to read from, while the browser records your microphone. You can do it in two ways:

- **At your own pace.** Read a scene, then press Space for the next. Each scene gets its part of the take, and
  grows when the words need longer.
- **While the clip plays.** Speak along with the pictures, and your words stay at the moment you said them.

Each take is one step to undo, and a new one takes the place of the last. You can record one scene again
without the others, or use a recording that you made elsewhere, which also takes the place of the last.

![Narration that is being recorded: the words of the scene, large, under its picture, with the time and the level of the microphone](assets/readme/narration.png)

### See what to check

A small warning sign on the timeline marks what a viewer would stumble over, and the list under "To check"
leads to each: words that are gone before anyone has read them, run off the frame or almost do, or are too small or too
faint, time in which nothing happens, a scene that takes long to export, a clip that begins with an empty frame, letters that no font can write, colors that your brand does not have, and numbers that no row backs. The AI
looks at the same list before it says that a clip is done.

### Put scenes in order

Drag scenes on the left to reorder them. Add one, copy it, rename it, or leave it out of the clip without
deleting it. The storyboard does the same with more room. A right-click on a scene, on something in it, or on
the timeline has what can be done with it.

### Export

| Format               | What you get                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| MP4                  | A video for mail, chat and slides, up to 4K and 60 frames a second.                                                |
| GIF                  | A moving picture for documents and tickets, without sound.                                                         |
| WebM                 | A video for web pages. It can be clear, in scenes with None as their background.                                   |
| MOV                  | A video for a video editor. It can be clear in the same way.                                                       |
| Pictures             | Every frame as a PNG, or only the moment that you see.                                                             |
| Web page in one file | Plays offline in any browser. Words, single numbers and timing can be changed in it, and people can comment in it. |
| Lottie               | For apps and web pages that play Lottie files, without sound.                                                      |
| Edit list            | An OpenTimelineIO file with a video of each scene and the sound, to go on with.                                    |

**Export** at the top has every way. "Export a video", or `Ctrl Shift E`, makes an MP4 of the whole clip at once when
that takes less than a minute and nothing is worth a look first. Otherwise it shows you what it is about to do. You can
also choose a format and a size, save the moment that you see as a picture, or publish.

Export the whole clip, one scene, or a part from one second to another. The dialog says how long the export
is and about how long it takes to make, before you start.

The dialog also shows what is worth a look first, such as a number that is in no row of your data or words
that show too briefly. Press one to go to it, or export anyway.

Under "Shape", the same clip comes out wide (16:9), tall (9:16), square (1:1) or portrait (4:5). All of the
picture shows with the clip's background around it, or it fills the frame and loses its edges. The scenes stay
laid out as they are, so ask the AI to lay the clip out for a shape that you use often. Captions in the picture
stay inside the frame.

Formats with sound have what you hear on the canvas. Switch "Sound" off when you export to leave it out.
You can go on working while it is made, or leave the page, and the page says when it is ready. The file goes into the clip's `build/` folder, which git leaves
out, and you can download it from the canvas.

Captions go into the picture, or into an SRT or VTT file beside the video. With a web page they are always in
a file beside it.

A Lottie file holds only shapes, so a scene with a blur, a mask or HTML cannot become one. The canvas then
says which scene has what. A scene with a video in it cannot go into a Lottie file or a web page either.

![The export is ready, with its length, size and place in the project, and a button to download it](assets/readme/export.png)

#### Comments from people without the plugin

Send the web page to someone. They press the comment button, say what they think of a moment, save a copy
and send it back. Then choose "Bring in comments from a web page" in the menu or above your comments.
Each one becomes a thread at its moment of the clip, and so does a list of what they changed. Bringing in
the same file again adds nothing twice.

These comments are for you. The AI does not act on them until you send an answer in the thread to the AI.

![The clip as a web page: it plays on the left, and on the right are two comments, each with its moment, and the field for the next one](assets/readme/web-page.png)

### Publish it for docs, decks and designs

An export is a file to send. A published version is for the other canvas plugins: a doc, a deck or a design
in the same project can play it, once its plugin shows clips. Choose "Publish the clip" under Export,
or ask the AI to publish the clip.

Each version stays as it is. You can go on changing the clip, and nobody's document changes under them. Publish
again when you are done, and those who show the clip are offered the newer version.

A version has the video as MP4 and WebM, a poster, the captions and a transcript, in `published/v1/` and so on.

![The published clip plays in a window over the canvas, with its version and date, and a line that says whether the clip has changed since](assets/readme/publish.png)

### Start from a deck

When the project has a deck made with deck-canvas, the page of templates has the button "Import a deck". It makes a clip
with a scene for each slide, named after its title. The speaker notes become the narration, and each slide is up
for as long as its notes take to say. A slide that the deck skips comes along as a hidden scene. Play it,
record it, or ask the AI to draw the scenes one after another.

The slides come in as pictures, so you cannot type over their words. The deck canvas has to be installed to
draw them. Without it you get the storyboard and the script.

### Your own brand

A clip takes its colors and fonts from a brand kit, the same kind that the other canvas plugins use. A
neutral starter kit is included. When you have others installed, choose one on the right under "Brand".

Without a brand kit, a clip can have colors of its own. The AI picks some that suit the subject, and you change
them on the right: choose "Its own" under "Colors", and set the background, the text, the accent and whatever else
has a color. Every scene follows at once.

Text in other scripts, symbols and emoji work with any kit. What its fonts lack comes from open fonts in the
plugin, so a finished video looks like the page.

A kit can also turn on an AI voice that reads the script in English. It is off without that. While it speaks,
the picture says "AI-generated voice".

### Light and dark

The canvas follows your system, or the choice you make under Theme in the View menu. Every canvas on the same
address then uses it. The clip keeps its own colors, light or dark, whichever you choose for it.

![The canvas in the dark theme, with a right-click menu open on the timeline](assets/readme/dark.png)

## Commands

| Command                 | What it does                                                      |
| ----------------------- | ----------------------------------------------------------------- |
| `/motion-canvas:new`    | Starts a clip from a brief, with a storyboard and a first cut.    |
| `/motion-canvas:open`   | Opens a clip, or says which there are.                            |
| `/motion-canvas:export` | Exports a clip, one scene or a part, in any format.               |
| `/motion-canvas:review` | Has a reviewer who did not make the clip say what to fix.         |
| `/motion-canvas:watch`  | Has the AI stay with the canvas and handle comments as they come. |

### Keys

`Ctrl K` opens the command menu, which has everything the canvas can do and every file of the project. Type words
that are in a file, such as a line of a scene, and it opens at that place. All files has the same search. In a clip, `Ctrl /` shows every key. On a
Mac's keyboard, use Command for Ctrl.

| Keys                          | What they do                          |
| ----------------------------- | ------------------------------------- |
| Space                         | Play or pause                         |
| Shift Space                   | Play only what the chosen thing does  |
| Left and right arrow          | One frame back or on                  |
| `,` and `.`                   | The same, also with something picked  |
| Arrows, with something picked | Move it by one, with Shift by ten     |
| Shift with an arrow           | One second back or on                 |
| Up and down arrow             | The scene before, or the next         |
| Alt with 3, 4 or 5            | Storyboard, scenes, script            |
| `Ctrl Alt R`                  | Suggestions and comments              |
| Shift M                       | Merge a scene with the next           |
| Shift A                       | Add a video or photo                  |
| Shift V                       | Record the screen or the camera       |
| S                             | Split the video at the playhead       |
| Shift C                       | Add a caption at the playhead         |
| C                             | Show or hide the captions             |
| `[` and `]`                   | Arrive here, leave here               |
| Alt with left or right arrow  | Move it by a frame                    |
| M                             | Hear the sound, or not                |
| Shift M, with one chosen      | Mute that sound, or the video's sound |
| Shift R                       | Record narration                      |
| F                             | Watch it on the whole screen          |
| Enter                         | Edit its words                        |
| T                             | Insert text                           |
| `Ctrl C`, `Ctrl X`, `Ctrl V`  | Copy, cut, paste                      |
| `Ctrl A`                      | Pick everything in the scene          |
| `=`, `-` and `0`              | Zoom the timeline in, out, all of it  |
| `Ctrl D`                      | Duplicate                             |
| `Ctrl G`, `Ctrl Shift G`      | Group, and take a group apart         |
| `Ctrl B`                      | Bold                                  |
| `Ctrl ]` and `Ctrl [`         | One step to the front, or to the back |
| Alt M                         | Comment on what is picked             |
| Alt A                         | Ask AI about what is picked           |
| `Ctrl Alt .`, `Ctrl Alt ,`    | Next suggestion, previous suggestion  |
| B                             | A suggestion before and after         |
| `Ctrl Alt Enter`              | Accept the suggestion that shows      |
| `Ctrl Alt Backspace`          | Reject the suggestion that shows      |
| `Ctrl Z`                      | Undo                                  |
| Alt Z                         | Undo the AI's last change             |
| `Ctrl Shift E`                | Export                                |
| Shift P                       | Publish                               |

## Where a clip is kept

| File                          | What it holds                                |
| ----------------------------- | -------------------------------------------- |
| `clip.json`                   | The title, the look, and the scenes in order |
| `scenes/<name>.tsx`           | What is on a scene                           |
| `scenes/<name>.timeline.json` | When things in it arrive, move and leave     |
| `script.md`                   | What is said in each scene                   |
| `parts/`                      | Drawings that several scenes share           |
| `data/`                       | Rows that charts show, as CSV or JSON        |
| `media/`                      | Videos, photos, diagrams and recordings      |
| `captions/<language>.json`    | The captions in a language                   |
| `comments/`                   | What was said about the clip                 |
| `suggestions/`                | Changes by the AI that wait for you          |
| `published/`                  | Published versions, for other canvases       |
| `build/`                      | Exports                                      |

They are ordinary files. Commit them to keep a history, and share a clip as you share code. When someone
changes them outside the canvas, the canvas shows it.

## Good to know

- **Published versions stay in the project**, a few megabytes each. Before you delete one, make sure that nothing
  shows it any more.
- **Recordings stay in `media/`**, also those you no longer use. A minute of narration takes about 6 MB,
  and one of the screen and the camera up to 100 MB. Delete the ones that you do not need.
- **A comment reaches the AI while its session is open.** One that you send when it is closed waits for the
  next session in the project.
- **"This" and "here" work in the chat too.** The AI can see what you have picked and where the playhead is.
- **The canvas runs on your machine**, for you alone. Others get the files or the video.
- **Everything stays in your project.** The plugin sends nothing anywhere. Speech models are kept outside it, in
  `~/.cache/canvas-models`, or `%LOCALAPPDATA%\canvas-models` on Windows, once for all projects.

## When something is wrong

- **"This machine has no ffmpeg".** Install it, on Windows with `winget install Gyan.FFmpeg`. Then close Claude Code
  and start it again from a new window, since an open one does not find it.
- **"The ffmpeg on this machine cannot write" a format.** Some builds leave formats out. Install a full build, or
  choose another format.
- **The AI does not answer a comment.** Its session is closed or busy. The page says when the AI is not listening. Your
  comment is kept, and reaches it in the next session in the project.

<!-- source-only -->

## Develop

```sh
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
pnpm install && pnpm check && pnpm licences
pnpm test:e2e    # in a browser, against the engine from `cargo build -p motion-canvas`
pnpm pictures    # takes the pictures of this file again
```

[docs/ARCHITECTURE.md](https://github.com/ryantsullivan/motion-canvas/blob/main/docs/ARCHITECTURE.md)
explains how the parts fit, and
[docs/FORMAT.md](https://github.com/ryantsullivan/motion-canvas/blob/main/docs/FORMAT.md) describes every
file of a clip.

<!-- /source-only -->

## License

motion-canvas is under the MIT license, in `LICENSE`. What comes with it keeps the license it has. All of those are in
`THIRD-PARTY-NOTICES.txt`, and those of the fonts are also beside them.
