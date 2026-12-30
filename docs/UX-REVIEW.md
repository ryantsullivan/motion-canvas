# UX review

The review that a canvas passes before it is done, as canvas-design's `docs/UX-REVIEW.md` asks. Standard:
canvas-design at `168dc18`. Round 6, 2026-12-28.

Result: no blocker and no major finding is open in the editor. Two reviewers who built none of it checked seven
builds, one after the other. The last thing that the second one asked for was new pictures in the README, which
were taken after that. They did not install the plugin from the README, and used no real Claude, screen reader,
touch screen or Windows, so those are not covered here.

## Tasks

| Task                                   | Finished without help | Against the best apps | Notes                                                                                    |
| -------------------------------------- | --------------------- | --------------------- | ---------------------------------------------------------------------------------------- |
| 1. Install, and a first clip by Claude | Partly tried          | As good               | Clips made with Claude's tools open at once. The install was not tried.                  |
| 2. A second clip from the home page    | Yes                   | As good               | A title and Enter, or one of six templates                                               |
| 3. Make something real                 | Yes                   | As good               | Text, shapes, media, charts and movement. There are fewer ready-made pictures and icons. |
| 4. Change how it looks                 | Yes                   | As good               | Turned things and lined up words are exact                                               |
| 5. Keyboard and right-click            | Yes                   | Better                | All that was tried has a key and a menu                                                  |
| 6. Ask Claude, accept and reject       | Yes                   | Better                | Before and after in the picture and on the timeline                                      |
| 7. Comment, reply, resolve and find    | Yes                   | As good               | A comment sits on the thing and on its time                                              |
| 8. Mistakes and recovery               | Yes                   | Better                | Typed words are kept when the engine stops or the page closes                            |
| 9. Export                              | Yes                   | As good               | One press, with useful warnings before it                                                |
| 10. Dark, 720 px and 200%              | Yes                   | As good               | Both themes look designed, and axe finds nothing                                         |

## Rules that fall short or do not apply

| Rule | What is here instead, and why                                                                                      |
| ---- | ------------------------------------------------------------------------------------------------------------------ |
| T1   | Play is under the picture and not in the top bar, which is where every video tool has it.                          |
| C6   | One undo for the person and Claude, as the plan settles. Each step says who made it.                               |
| K4   | `Alt-Z` takes back Claude's last change only while no other change came after it, because of the one undo.         |
| C9   | Claude's line in the status bar stays for 20 seconds after its last tool, since nothing tells when Claude is done. |
| R    | No phone or tablet layouts, which the owner left out. Touch on a laptop works, and so do windows down to 720 px.   |

## Findings of this round

| Id  | Rank  | What a person saw                                                                                   | Fixed by                                                    |
| --- | ----- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 1   | Major | A press on a drawing of several parts picked one part, and nothing made a group.                    | Group and Ungroup, and a press that picks the whole drawing |
| 2   | Major | A chart's second color looked like Claude's own.                                                    | Other chart colors in the starter kit                       |
| 3   | Major | Nothing could be turned by hand.                                                                    | A round handle and a Turn field                             |
| 4   | Major | Lining up the lines of a text moved it across the frame.                                            | The text keeps its box                                      |
| 5   | Major | Words that were typed on a turned text jumped when typing ended.                                    | The first line stays where it is                            |
| 6   | Minor | Several things at different angles had an empty Turn field.                                         | It says "Mixed"                                             |
| 7   | Minor | A width that was typed for a photo moved its top edge.                                              | It gets larger from its corner                              |
| 8   | Minor | A circle could not become an oval.                                                                  | The circle in the Insert menu can                           |
| 9   | Minor | The timeline left rows out while there was room.                                                    | It fits what the scene has                                  |
| 10  | Major | A handle over the Play button took the press.                                                       | The play buttons go first                                   |
| 11  | Major | After the first drawing of a scene was undone, its settings stayed, and changing one lost the redo. | They go with the drawing                                    |
| 12  | Major | The README's pictures showed an older canvas.                                                       | New pictures                                                |
| 13  | Minor | A turned group with a part that moves could not be taken apart.                                     | It can, and the part keeps its way                          |
| 14  | Minor | Undo and redo of a group did not pick what was picked before.                                       | They do                                                     |
| 15  | Minor | The round handle had the browser's own tooltip.                                                     | The shared one, with what Shift does                        |
| 16  | Minor | The toolbar covered words beside something in a group.                                              | It leaves them free                                         |
| 17  | Minor | After undo and redo in an empty scene the arrow keys did nothing.                                   | The keys go back to the scene                               |

## Can wait

| What                                                                              | Why                                                                                |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Captions are white with an outline by themselves                                  | Another default would change finished clips. Color and a band are one choice away. |
| A new chart can land on other things in a full scene                              | It is picked, so one drag moves it.                                                |
| A long paste covers the text that is there                                        | The new text is picked, so one drag moves it.                                      |
| Templates are wide only, and a video has one speed                                | Both are for later.                                                                |
| No opacity or rounded corners for photos                                          | Claude can write them.                                                             |
| The timeline lists what is at the back on top                                     | It is the order of the code.                                                       |
| Some timeline controls are under 24 px                                            | Each has a key or a menu that does the same.                                       |
| A turned chart has corners only                                                   | A chart that is stretched while it is turned can only be shown bent.               |
| A turned group shifts a little when a part of it gets larger                      | It turns around its middle.                                                        |
| A group that gives its parts colors or letters cannot be taken apart              | They would lose them.                                                              |
| What a loop draws has no order of its own                                         | It is one thing in the code. Claude can change it.                                 |
| Changes to one thing within 0.7 s are one step of undo                            | The README says so.                                                                |
| The undo history is gone after a clip is deleted and brought back                 | The clip itself comes back whole.                                                  |
| A photo and a video that are dropped together take two undos                      | The copy of the video arrives later.                                               |
| A reload in the middle of a word can lose its last letter                         | It is saved at each pause.                                                         |
| Two undos and two redos within a third of a second leave a new heading not picked | Hardly anyone presses so fast, nothing is lost, and a press picks it.              |
| Suggested keyframes only say that something "moves differently"                   | The before and after beside it show how.                                           |
| The toolbar can cover words in a full scene, or at 200% zoom                      | Escape or a drag frees them.                                                       |
| The check before an export takes as long as drawing the scenes                    | A button goes past it.                                                             |

## Ideas for later

- More to draw with: icons, illustrations and the kit's own fonts.
- Previews that move for each way that something can arrive.
- For new clips, captions that suit the background of the scene.
