# The clip format

A clip is a folder with a `clip.json`, anywhere in a project. Everything in it is a plain file that a
person, Claude or git can read and change, also while the clip is open.

```
clips/quick-access/
  clip.json                       what the clip is, and its scenes in order
  scenes/the-wait.tsx             what is on a scene
  scenes/the-wait.timeline.json   when and how things on it move
  script.md                       the narration
  captions/en.json                captions, a file for each language
  parts/loaf.tsx                  a drawing that several scenes share
  data/days.csv                   rows that charts draw, as .csv or .json
  media/                          videos, photos and sound
  comments/t-1.json               a comment thread
  suggestions/s-1.json            a change by Claude that waits for the person
  published/v1/                   a published version, which never changes
  build/                          exports, kept out of git
```

Only `clip.json` has to be there. `examples/quick-access` is a whole clip, `examples/request-flow` one with a shared drawing,
charts and a diagram, `examples/in-review` one with a comment and a suggestion, and
`node scripts/check-schemas.mjs <folder>` checks one.

## `clip.json`

Its schema is `schemas/clip.v1.schema.json`.

| Field          | Required | What it is                                                                                                                                                                                                                                                     |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`      | yes      | `1`. A file with a newer version is not opened, and never written over.                                                                                                                                                                                        |
| `title`        | yes      | The clip's name.                                                                                                                                                                                                                                               |
| `scenes`       | yes      | The scenes, in the order they play.                                                                                                                                                                                                                            |
| `claim`        | no       | The one thing the clip says, in a sentence.                                                                                                                                                                                                                    |
| `brief`        | no       | What was asked for: `audience`, `place` and `seconds`, the length wanted.                                                                                                                                                                                      |
| `kit`          | no       | The id of the kit it takes its look from. `starter` when missing.                                                                                                                                                                                              |
| `theme`        | no       | `light` (when missing) or `dark`.                                                                                                                                                                                                                              |
| `colors`       | no       | Colors of its own, for a clip without a brand kit. See [Colors of its own](#colors-of-its-own).                                                                                                                                                                |
| `size`         | no       | The frame, as `width` and `height` in pixels. 1920 by 1080 when missing. Use even sides.                                                                                                                                                                       |
| `fps`          | no       | Frames a second. 30 when missing.                                                                                                                                                                                                                              |
| `mode`         | no       | How Claude's edits are meant to land: `auto` (when missing), `suggest` or `direct`.                                                                                                                                                                            |
| `touched`      | no       | `true` once a person has changed the clip on the canvas. See [Suggestions](#suggestions).                                                                                                                                                                      |
| `audio`        | no       | Sounds: music, effects, narration and the sound of videos. See [Sounds](#sounds).                                                                                                                                                                              |
| `template`     | no       | The template it started from: its `id`, and in `madeUp` the versions of its words, drawings and rows. What still matches one is the template's, and `check` says so.                                                                                           |
| `captionLook`  | no       | How the captions look in the picture: `size` (`small`, `normal`, `large`), `place` (`bottom`, `middle`, `top`), `color` (`#rrggbb`) and `behind` (`outline`, `band` from edge to edge, `none`). Normal, at the bottom, white and with an outline when missing. |
| `knownNumbers` | no       | The numbers in the clip that the person says are right though no row in `data/` has them, as they are written, such as `"77"`.                                                                                                                                 |

A scene is also its card on the storyboard:

| Field     | Required | What it is                                                                                                                                                               |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`      | yes      | Names its files. 1 to 64 lowercase letters, digits and hyphens, starting with a letter or digit.                                                                         |
| `name`    | yes      | What people call it.                                                                                                                                                     |
| `seconds` | yes      | How long it plays, to the millisecond, up to an hour.                                                                                                                    |
| `words`   | no       | The point it makes, in a sentence. What is said aloud is in the [script](#the-script).                                                                                   |
| `picture` | no       | What it shows, in a line.                                                                                                                                                |
| `hidden`  | no       | `true` leaves it out when the clip plays and in exports.                                                                                                                 |
| `begins`  | no       | How it takes over from the scene before: `with` (`fade`, `slide`, `wipe`, `circle`), `seconds` (0.1 to 3) and, for a circle, `x` and `y`. A cut when missing. See below. |
| `merged`  | no       | The scenes that were merged into it: the `id` of each, and `at`, the second it begins there. Comments on them are found by it.                                           |

A scene without a TSX file is not built yet. Fields that this version does not know are kept as they
are, at every level of `clip.json`.

A scene that `begins` in one of these ways is drawn over the last frame of the scene before it, which
stands still. No length changes: the seconds are the first ones of the scene itself, and no more than it has. At
`t` seconds with `p = t / seconds`, as much of it has come as `p * p * (3 - 2 * p)`. A `fade` mixes the two
pictures by that part, a `slide` pushes the one before out to the left, and a `wipe` uncovers the new one from
the left. A `circle` uncovers it from `x` and `y`, in the pixels of the clip and within its frame, or from its middle.
Its radius is that part of the way to the furthest corner. The first scene that plays has nothing to take over from, and begins with a cut.

## The script

`script.md` holds the narration: what is said aloud in each scene, under a heading of the second level that
is the scene's id.

```md
# Access on day one

## the-wait

A new starter waits fifteen days for access.

## the-ask

Ask for access before the first day.
```

A scene without a part, or with an empty one, has no narration. The parts can be in any order, and the
first counts when a scene has two. What comes before the first of these headings, and the part of a scene
that is not in `clip.json`, is kept and shown as words that belong to no scene, apart from a title. Any
other heading is part of the words. A scene that is deleted on the canvas or by Claude takes its part along.

## Sounds

Sound is described, not stored: `audio` is a list of cues, and the shared engine mixes them into one track
that is as long as the clip's frames. canvas-design owns what the cues mean and how they are mixed
(`docs/SOUND.md` there), and this is the same list of fields.

```json
[
  { "id": "bed", "kind": "music", "preset": "warm", "tempo": 90, "key": "D major" },
  { "id": "voice", "kind": "narration", "src": "media/take-2.wav", "scene": "the-wait", "in": 1.2 },
  { "id": "lands", "kind": "effect", "preset": "tick", "scene": "the-wait", "element": "number" }
]
```

| Field               | For                  | What it is                                                                                                                                                             |
| ------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `kind`        | all, required        | `music`, `effect`, `narration` or `media`, the sound of a video or another recording.                                                                                  |
| `muted`             | all                  | `true` leaves it out.                                                                                                                                                  |
| `scene`             | all                  | The scene that `at` counts from. The start of the clip when missing.                                                                                                   |
| `element`, `event`  | all                  | An element of that scene that `at` counts from, as it starts to arrive (`enter`), has arrived (`landed`, when missing), starts to leave (`exit`) or has left (`gone`). |
| `at`, `seconds`     | all                  | When it starts and how long it sounds, in seconds. `at` can be below 0, to be early.                                                                                   |
| `gain`              | all                  | Decibels louder or softer than its kind usually is.                                                                                                                    |
| `fadeIn`, `fadeOut` | all                  | Seconds.                                                                                                                                                               |
| `duck`              | music, media         | Decibels it goes down while someone speaks. 12 for music when missing, and 0 for media.                                                                                |
| `preset`            | music, effect        | `warm`, `bright`, `calm` or `drive` for music; `tick`, `pop`, `chime`, `thud`, `whoosh` or `rise` for an effect, which has to have one.                                |
| `tempo`, `key`      | music                | Beats a minute, and a key such as `F#` or `A minor`.                                                                                                                   |
| `seed`              | music                | Another number is another tune in the same style.                                                                                                                      |
| `src`               | recordings, required | The file, by its path in the clip's folder.                                                                                                                            |
| `in`, `out`         | recordings           | The part of the file that is used, in seconds. A trim or a split never changes the file.                                                                               |
| `generated`         | narration            | `true` when an AI voice says it.                                                                                                                                       |

A sound that names a scene or an element moves with it.

While a sound with `generated` is heard, the preview and every frame say "AI-generated voice", top right. Only
the plugin sets the field, and neither a tool nor the page takes it away: the file says so itself, in a comment. An AI voice speaks only when the clip's
kit allows it, with a file `motion.json` in the folder that its `kit.json` names under `canvases.motion`:

```json
{ "voice": { "ai": true, "speaker": "heart", "speed": 1 } }
```

`speaker` is `heart` or `michael`, and `speed` is from 0.7 to 1.3. Both can be missing. Without the file, or
with `ai` as `false`, the voice is off, and the outline says so of a clip that still has one.

## Timing

The clip is as long as its scenes that are not hidden, one after another. Lengths are whole
milliseconds and are added as whole numbers. A scene starts at the frame nearest to the end of the one
before it: with `ms` the milliseconds before it, frame `floor((ms * fps + 500) / 1000)`. Starts are
worked out from the beginning of the clip each time, so frames never drift, and 30 and 60 frames a
second start each scene at the same moment to within half a frame.

## Scenes

`scenes/<id>.tsx` has one React component as its default export, compiled by the engine's TSX compiler. It
draws SVG in the pixels of the frame, and what it draws goes into an `<svg>` of that size. An element
that moves has a `data-dc-id`. Everything else gets an id worked out from the code, which changes with
it, so the page writes one into the code before it gives such an element a track.

SVG breaks no lines, so a further line of a `<text>` is a `<tspan>` with the `x` of the text and `dy="1.2em"`. A
line that was only broken for want of room has `data-soft="true"`, and is joined with the one before when the
words, their size or the width change. `data-wrap` on the text is how wide its lines may be, in pixels of the
frame. Without it they go on to the edge of the frame. Both are for the page, and change nothing of the picture.

A scene can import only these:

| Import            | What it gives                                                                                                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `react`           | React.                                                                                                                                                                                                                           |
| `@motion`         | The time and the values of the timeline (`vendor/canvas-design/docs/MOTION.md`).                                                                                                                                                 |
| `@kit`            | The look of the clip's kit and theme: `color` by name in camel case (`color.textMuted`), `chart`, a list of colours for series, `font` (`sans`, `serif`, `mono`) and `theme`. `accentText` is the colour of words on the accent. |
| `@chart`          | Charts, numbers and diagrams: see [Charts](#charts).                                                                                                                                                                             |
| `../parts/<name>` | The drawing in `parts/<name>.tsx`: see [Shared drawings](#shared-drawings).                                                                                                                                                      |
| `../data/<file>`  | The rows of that file, as a list of objects.                                                                                                                                                                                     |
| `../media/<file>` | A picture of the clip, as an address for `<image href>`: PNG, JPEG, WebP, GIF or SVG. A video is not imported: its track names it.                                                                                               |

So a clip is shown in another brand, or in the other theme, without a change to its scenes.

### Colors of its own

A clip whose kit is `starter` can have `colors` in its `clip.json`, at most 48, each a name in camel case with a
`#rrggbb`:

```json
"colors": { "canvas": "#f6e7cf", "text": "#3b2417", "accent": "#c4572b", "crust": "#b5682a" }
```

Scenes read them from `@kit` by their names, such as `color.crust`, and `check` holds the clip to them as to a
kit. A name that the kit has too (`canvas`, `text`, `accent`, `surface`, `chart1` and so on) replaces the kit's.
When one of `canvas`, `text` and `accent` is there, those of the kit's names that depend on them follow: surfaces,
borders, muted words, words on the accent, and the first color of charts. The clip is dark when its `canvas` is,
whatever its `theme` says.

With only other names in it, the clip looks like the starter kit in its `theme`, and has these beside it.

With a brand kit, the kit's own names stay the kit's. A name that it lacks still gets the clip's color, so that
the scenes can be drawn.

### Shared drawings

`parts/<name>.tsx` is a component that several scenes draw, such as a loaf or a clock. Its name has lowercase letters,
digits and hyphens, and its default export is the drawing. It can import only `react`, `@motion` and `@kit`, and gets
anything else as a prop. Its elements cannot be picked or timed: a `data-dc-id` in it is left out, and the element
around it in the scene is what moves. A scene that imports one which is missing or does not compile cannot be drawn.

`scenes/<id>.timeline.json` has a track for each element that moves, by that id, with times in seconds
from the start of the scene. canvas-design owns its format, described in
`vendor/canvas-design/docs/MOTION.md`, and its `canvas-motion` crate reads, checks and writes the file.
This is a small one:

```json
{
  "version": 1,
  "tracks": {
    "number": { "enter": { "at": 0.2, "dur": 0.6, "preset": "rise" } }
  }
}
```

## Videos and photos

`media/` holds the files that a person brings in, as they came. Only a photo that a camera stored on its
side, or that is larger than a 4K frame, is saved anew. Videos are MP4, MOV or WebM, up to 10 minutes each
and an hour in all, and photos are PNG, JPEG, WebP, GIF or SVG.

A video is an element `Film` of a scene, which says where it is, and a `film` on that element's track, which
says what plays when:

```tsx
<Film data-dc-id="tour" x={960} y={0} width={960} height={1080} />
```

```json
{
  "tour": {
    "film": [
      { "src": "media/desk-tour.mp4", "at": 0, "in": 1.5, "out": 4 },
      { "src": "media/desk-tour.mp4", "at": 2.5, "in": 9, "out": 12, "muted": true }
    ]
  }
}
```

Each piece plays the part of its file from `in` to `out` and starts at `at`, in seconds of the scene. A trim
or a split changes only these numbers and never the file. `gain` makes its sound louder or softer in
decibels, and `muted` leaves it out. The sound of videos is worked out from the pieces, so it is not in
`audio`. `fit="contain"` on the `Film` shows all of a video that has another shape than its box. Without it the
box is filled, and `align` says which part shows: `start` for the left or the top, `end` for the right or the
bottom.

A recording of the screen and the camera is two such files, `media/screen.webm` and `media/camera.webm`, and two
elements, `screen` and `camera`. `in` makes both start at the same moment. The microphone is in the file of the
camera, or in the one of the screen when there is no camera.

What was heard in a recording is kept in `build/.preview/`, so that writing captions again takes no time. The
folder can be deleted.

## Captions

`captions/<language>.json` has the captions in a language, named by a code such as `en` or `pt-BR`. Its schema
is `schemas/captions.v1.schema.json`.

```json
{
  "version": 1,
  "cues": [
    { "scene": "the-wait", "at": 0.2, "until": 4, "text": "A new starter waits fifteen days." },
    { "scene": "the-ask", "at": 0, "until": 5, "text": "Ask before the first day.", "check": true }
  ]
}
```

The times are seconds from the start of the scene, so captions stay with their scene when it moves or when
one before it gets longer. `check` marks one that Claude wrote, or a model that
listened to a recording, and nobody has looked at yet. It goes when a
person changes the caption or says that it is right. SRT and WebVTT files, whose times count from the start
of the clip, are read into this and written from it. One in `captions/` does not show by itself.

## Rows

A file in `data/` is a table. Its name is letters, digits, dots, hyphens and underscores.

- **CSV**: the first line names the columns. A cell such as `$1,200`, `12%` or `(300)` is a number, and is
  shown the way it is written. A column of years is text, since it names rows.
- **JSON**: a list of objects, or a list of lists with the names first.
- **A copy of a published range** (`sheet-range.v1`, which sheet-canvas owns). Its `source` says which workbook
  it is from. The clip never changes by itself: when the workbook has another `hash`, the page and `check` say
  so, and the file is replaced when the person agrees.

A scene gets only the files that its code names in quotes, so a change of a row changes only the frames of
the scenes that show it.

## Charts

`@chart` has `BarChart`, `LineChart`, `AreaChart`, `Waterfall`, `Donut`, `CountUp`, `ValueStrip`, `DataTable` and
`Diagram`, and `rowsOf` and `turned` for drawings of your own. A chart is one element with one track.

| Prop                                | What it is                                                                                                                                                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rows`                              | The name of a file in `data/`.                                                                                                                                                                                                          |
| `label`, `value`                    | Columns. The first with words and the first with numbers when missing. Of rows with numbers alone, the first column has the names, unless there is only one row. `value` can be a list, for all but `Waterfall`, `Donut` and `CountUp`. |
| `pick`                              | The row or the column that the scene is about, or a list of them.                                                                                                                                                                       |
| `states`                            | A list of `{ rows, label, value }`. What a state leaves out is the chart's own.                                                                                                                                                         |
| `x`, `y`, `width`, `height`, `size` | Its place, and the size of its words, in pixels of the frame.                                                                                                                                                                           |
| `color`                             | The color of its marks, of its first series, or of what is picked. The kit's accent when missing.                                                                                                                                       |
| `short`                             | Whether large numbers are written as 1.2M. By itself from 100,000.                                                                                                                                                                      |
| `stacked`, `direction`              | `BarChart`: one bar for each row, and `up` or `across`.                                                                                                                                                                                 |
| `totals`                            | `Waterfall`: the rows that are a total and not a step.                                                                                                                                                                                  |
| `row`, `before`, `after`, `from`    | `CountUp`: the row (its name, its place from 0, `last` or `total`), words around it, and where it starts.                                                                                                                               |
| `columns`                           | `DataTable`: which ones, in order.                                                                                                                                                                                                      |
| `of`, `colors`                      | `Diagram`: an SVG file in `media/`, and `own` to keep its colours.                                                                                                                                                                      |

Its track adds three things to the timeline format, which the clip gives to `canvas-motion` as a preset and
properties of its own:

- the preset `build` for `enter` and `exit`, which brings its parts one after another, `stagger` seconds apart;
- `--state`, from 0, for which of its `states` it shows, with a morph in between;
- `--pick`, a text, for what it points out from then on.

The parts of a diagram are the elements with a `data-anchor` or an `id` in its SVG file. A part that joins
two others comes half a step before the later one.

A file in `scenes/` that `clip.json` does not name is left alone and is not part of the clip.

When `clip.json` is damaged while the clip is open, such as by a git merge that left both sides in it, the
changes wait and the page says that they are not saved. Saving the open clip over it keeps the damaged file
beside it as `clip.damaged.json`, or with a number when there is one already. Nothing reads that file.

## Comments

`comments/<id>.json` is one thread. Its schema is `schemas/comment.v1.schema.json`.

| Field      | Required | What it is                                                                                                                                                                                                            |
| ---------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`  | yes      | `1`.                                                                                                                                                                                                                  |
| `anchor`   | yes      | What it is about. `{}` is the whole clip.                                                                                                                                                                             |
| `status`   | yes      | `open` or `resolved`.                                                                                                                                                                                                 |
| `comments` | yes      | What was said, oldest first: `id`, `author`, `body` and `createdAt`, and `toClaude` on what was sent to the AI. `editedAt` when it was worded again. `via` is `copy` on one that was written in an exported web page. |

The anchor has a `scene`, `from` and `to` in seconds from the start of that scene, and `elements`, the ids
of what it is on, the main one first. Without `from` it is about the whole scene. `movedAt` is when the main
element first moved as the stretch was chosen: when that changes, the stretch moves by as much, and it always
stays inside the scene. `quote` has the element's words at the time.

The product says AI, not Claude. The files keep the names they began with, so that every clip still opens: an
author is of the kind `claude`, with the name `AI`, and `toClaude` marks what was sent. Older clips have the
name `Claude`, which the page shows as AI.

A thread waits for the AI when the last word in it is a person's, and it was sent to the AI: by `toClaude`, by
`@ai` in the text (or `@claude`, as older clips have it), or because the thread was sent to the AI before.
What came `via` a `copy` never asks the AI for anything, since whoever wrote it can be outside the project. It
waits for the AI once a person in the project sends an answer in its thread to the AI.

## Suggestions

`suggestions/<id>.json` is a change that waits for the person. Its schema is
`schemas/suggestion.v1.schema.json`.

| Field       | Required | What it is                                     |
| ----------- | -------- | ---------------------------------------------- |
| `version`   | yes      | `1`.                                           |
| `createdAt` | yes      | When, in UTC.                                  |
| `changes`   | yes      | What it changes.                               |
| `reason`    | no       | Why, in a sentence.                            |
| `batch`     | no       | The same for suggestions that belong together. |
| `thread`    | no       | The comment thread it answers.                 |

Each change names a map of [the live clip](#the-live-clip) as `in`, a `key` there, and what is there `before`
and `after`. A missing `before` adds the thing, and a missing `after` takes it away. Accepting puts the
difference between the two into the clip as it is by then, field by field and line by line, so what others
changed meanwhile stays. When both changed the same thing, the suggestion cannot be accepted and says so.
Accepting and rejecting delete the file, as a step that undo takes back.

A change by Claude becomes a suggestion by the clip's `mode`. In `suggest` all of them do, and in `direct`
none unless Claude asks for it. In `auto` they are made at once until `touched` is `true`; from then on a
change to something that is there is a suggestion, and adding something is not. A change that answers a
comment is a suggestion in `auto` too, unless it only draws where nothing is drawn yet: a clip without scenes, or
a scene that is a card.

## Published versions

Publishing makes a video of the clip as it is and puts it, with all that another program needs to show it,
into a folder that never changes again: `published/v1/`, then `published/v2/`. Docs, decks and designs name
the clip and one of these versions.

| File             | What it is                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- |
| `clip.v1.json`   | What the version is and which files it has. It is written last, and a folder without it is not a version.            |
| `clip.mp4`       | The video, at the size of the clip. It is missing when the machine's ffmpeg could not write one.                     |
| `clip.webm`      | The same video for browsers that do not play the first. It is missing when the machine's ffmpeg could not write one. |
| `poster.png`     | The first scene, at the moment when everything in it has arrived.                                                    |
| `<language>.vtt` | The captions of each file in `captions/`, as WebVTT.                                                                 |
| `transcript.txt` | The title, and what is said in each scene. Where nobody speaks, the words of the scene's card.                       |

The schema of `clip.v1.json` is `schemas/published.v1.schema.json`, and `schemas/published.v1.example.json`
is one that follows it. Its files are named there with their media types and sizes, and a program goes by
those and not by the names above. `scenes` has when each scene starts. `madeFrom` is the same for a clip
that has not changed since, and publishing such a clip makes no new version. `lacks` names what the
machine's ffmpeg could not write, as the media type of a video or `sound`. Where the machine can write it by
now, publishing makes a new version of an unchanged clip too. When only one of the videos can have the sound,
the other is left out. A number is never used twice
while its folder or a later one is there.

Another canvas gets a version through the engine's embed contract
(`vendor/canvas-design/engine/ARCHITECTURE.md`), by the kind `motion`, the clip's folder and the version's
name, such as `v3`. Without a name it gets the newest, and stores the name that comes back. The answer also
names the newest version when that is another one.

## The live clip

While a clip is open, it is a yrs document named `motion:<folder>`. The engine keeps the document and
the folder in step. Every map but `files` and `drawings` holds JSON texts.

| Map           | Key                  | Value                                                                                                                   |
| ------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `clip`        | a field              | The field of `clip.json`. `scenes` and `audio` are lists of ids, in order.                                              |
| `scenes`      | a scene's id         | The scene.                                                                                                              |
| `audio`       | a sound's id         | The sound.                                                                                                              |
| `timelines`   | `<scene>/<field>`    | A field of the scene's timeline, other than its tracks.                                                                 |
| `tracks`      | `<scene>/<element>`  | The track of one element.                                                                                               |
| `threads`     | a thread's id        | The thread, without its comments.                                                                                       |
| `comments`    | `<thread>/<comment>` | One comment.                                                                                                            |
| `suggestions` | a suggestion's id    | The suggestion.                                                                                                         |
| `files`       | a path in the folder | A `Y.Text` with the scene's code, the script, captions or rows.                                                         |
| `published`   | a version's name     | When it was published, as `{ "published": "…" }`. The engine fills it from the folder, and it is never saved or undone. |
| `drawings`    | a file in `media/`   | What tells this version of a diagram from the one before, for open pages. It is in no file.                             |

So two people can move two elements at once, or type in one script, and keep both changes. What is in
`media/`, `published/` and `build/` is not in the document, and neither is a file over 1 MB. A text that grows past
that on the canvas is not saved, and the clip says so.

A file is written only when what it holds has changed. When files change on disk, only what changed in
them reaches the document. Where the same thing, or the same
lines of a text, changed in both, the disk wins. A file that cannot be
read, such as one with conflict marks from git, is never written over. The clip keeps its last good
copy and says why.

A scene leaves the clip when `clip.json` no longer names it, and its two files are then deleted if they
have not changed since they were last read.

## Undo

A clip has one undo stack while it is open. Each step is one change by anyone: one tool call by Claude,
one drag or run of typing on the canvas, or one change of the files on disk. Undo takes back the latest,
whoever made it, and says whose it was. It goes back 500 steps, and it is empty when the clip is opened
again.

Changes on the canvas to the same things within 0.7 seconds are one step. Comments are not steps: undo leaves
what people said alone.

## Who is at work

While Claude works on a clip, its state in the document's awareness has `status`, a few words for the
person, `scene` and `elements`, what it is on, `changed` when it has just changed them, and `turn`, which
goes up with each call. A page shares `selection`: `view` (`storyboard`, `scenes` or `script`), `scene`,
`elements`, `sound`, the id of a sound that is picked, `time` in seconds from the start of the scene, and
`at`, when it was shared.
