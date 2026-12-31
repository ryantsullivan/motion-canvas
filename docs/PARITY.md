# Parity checklist

What Claude Motion does is the least that motion-canvas has to do. Each line is one row of that list with
the test that shows it. A line is ticked only when a test or an eval has shown it, and says in words what is
still unproven. The first release does not wait for M1 and M3, whose evals have not been run.

`parity.spec.ts`, `north-star.spec.ts` and the other `*.spec.ts` files are in `canvas/e2e`, and run against
the real engine. The `*.rs` files are in `crates/motion-canvas/tests`. The evals are in `evals/`, and need a
Claude model to run: `node scripts/plugin.mjs evals` checks for free that they would load.

- [ ] M1: `/motion-canvas:new` with a one-line brief opens a canvas with a first cut. The tools do it
      (`north-star.spec.ts`). That Claude does it from the brief is in the eval `brief-to-storyboard`, which has
      not been run.
- [x] M2: Six starting templates: an explainer, an animated chart, a walkthrough, a title card, a before and
      after, and a data story (`templates.rs`, `pages.spec.ts`; `legible.rs` checks how each reads in light and dark)
- [ ] M3: Claude asks who watches, where it plays and how long, and goes by the answers. The skill says so, and
      the evals `asks-who-where-how-long` and `brief-to-storyboard` have not been run.
- [x] M4: Words, a chart, a shape and a picture each arrive, move and leave (`parity.spec.ts`)
- [x] M5: Every frame comes from the scene's code and the person's own files. The plugin calls no model for
      pictures, and its exports are the same on a machine without a network (tried by hand).
- [x] M6: One word, one number or one length changes only the frames that show it, by the hash of every frame
      (`parity.spec.ts`)
- [x] M7: The same three changes work on the canvas and through Claude's tools, and each shows on the other side
      within a second (`canvas.spec.ts`)
- [x] M8: Music and six kinds of effect are made from code, without a sound file (`parity.spec.ts`, `sound.rs`)
- [x] M9: Imported videos keep their sound, and music has a button on the timeline that mutes it
      (`media.rs`, `sound.spec.ts`)
- [x] M10: An AI voice, off until a kit turns it on, and labelled in every picture and file (`speech.rs`,
      `recording.spec.ts`, `player.spec.ts`). The tests put a file in place of the voice. The real model was
      tried by hand on Linux, outside the editor. It spells out names that it does not know.
- [x] M11: Narration is recorded in the browser beside the script, and lands on the timeline by scene
      (`sound.spec.ts`, `north-star.spec.ts`). The tests use the browser's pretended microphone. Nobody has
      recorded with a real one yet.
- [x] M12: MP4, MOV and WebM videos of a minute, 13 in one clip, and photos (`parity.spec.ts`, `media.rs`). The
      limits are 10 minutes a video, 40 videos and an hour in all.
- [x] M13: Videos are trimmed and split without a change to their file, and a cut can be undone
      (`media.spec.ts`, `media.rs`)
- [x] M14: Captions are typed, come from an SRT or VTT file, or are written by Claude and marked for checking
      (`media.spec.ts`). Captions of a recording follow its words through trims (`speech.rs`,
      `recording.spec.ts`), with planted words. The real model was tried by hand on recorded
      speech, on Linux and outside the editor: about 6 words in 100 were wrong in clear English, and about 20 with
      a strong accent.
- [x] M15: Record the screen, the camera or both, as a scene (`recording.spec.ts`). The tests use the screen and
      camera that the browser pretends to have. Nobody has recorded with real ones yet.
- [x] M16: MP4 and GIF, of the whole clip and of one scene (`parity.spec.ts`, `canvas.spec.ts`), in
      four shapes (`export.rs`)
- [x] M17: A MOV with a clear background, read back pixel by pixel (`parity.spec.ts`)
- [x] M18: An export without sound, and Claude can take the sounds away (`parity.spec.ts`, `sound.spec.ts`)
- [x] M19: A clip is only in its folder until somebody commits or exports it. The plugin sends nothing of it
      anywhere. The only thing it asks the network for is a speech model, after a yes (`speech.rs`).
- [x] M20: Files to go on with elsewhere: a ProRes MOV, a PNG of every frame, captions and an OpenTimelineIO edit
      list (`export.rs`, `media.rs`). The edit list has not been opened in a video editor yet.
- [x] M21: The length of an export and about how long it takes are shown before it starts (`canvas.spec.ts`)
- [x] M22: A clip that is copied elsewhere opens with the same outline, files and frames (`parity.spec.ts`)

## The north star

The story that the plan ends its second phase with runs from start to finish in `north-star.spec.ts`: five
beats on the storyboard, scenes that fill in while the person watches, a scene dragged shorter, a number typed
over, narration by scene, two comments between seconds 18 and 22, two suggestions with a bar for the new time,
one of them accepted, a video with captions, and a published version that plays by the contract of the shared
engine. What the test cannot show is Claude's own part, which is written into it, and the clip inside a real
deck, whose canvas has to show clips first.
