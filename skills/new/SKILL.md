---
name: new
description: >-
  Start a new animated clip in the live canvas from a brief, with a first cut: an explainer, a chart that
  moves, an animated title or a short video of an argument. Use when the person asks to animate something
  or for a new clip or motion graphic, or types /motion-canvas:new.
argument-hint: '[what it is about, for whom, how long]'
---

# Start a clip

Load the `motion-canvas` skill first if it is not loaded, and read its `references/scenes.md`. They have
the rules this one relies on.

What the person asked for: $ARGUMENTS

The first cut is a finished clip, and not a sketch: the person should want to show it as it is, and change a
word or a color here and there. What they would have to ask for next, you do now. So every scene is drawn
and moves, it has sound, `check` finds nothing, and you have looked at all of it from the first second to the
last before you hand it over.

**When a comment on the canvas asked for it**, the clip is there already and empty, or a storyboard. The
comment is the brief, and the `brief` in the outline has who watches, where it plays and how long. Read the
files that it names. If one is not there any more, say so in the thread and ask for it again, and do not draft
without it. Otherwise do not ask first: pick what is missing. Fill the clip with one `edit_clip` in place of
`new_clip`: the claim, `colors` and the scenes with `add`. Keep the cards that the person wrote. Use `mode`
as `direct` until you hand it over, since it is all still your draft, but read a scene again before you
change it, and leave what they changed. What step 6 says goes into the thread with `reply`.

## 1. The brief

Read what they gave you, including any file they named. Three things shape the clip more than any other:

- **Who watches**, and what they know already.
- **Where it plays**: a town hall, a web page, a feed, inside a document.
- **How long** it should be.

When the brief leaves some of them out, ask for those, and only those, in one go: with the
`AskUserQuestion` tool when you have it, and otherwise in one short message. Give two to four answers to
pick from for each, the one you would choose first. Add what the clip should say when you cannot tell, and
the shape when the place leaves it open. If the person says to just start, or cannot answer, take your own
picks and say them in one line: "I assumed 30 seconds, wide, for people who have not heard of it."

Never make up a number, a name or a quote. When the story needs one that they did not give, put a clear
stand-in and say so.

Let the answers decide:

| Answer                      | What follows                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------ |
| People who are new to it    | One idea to a scene, 5 to 8 seconds each, and no word they would have to look up.    |
| People who know it well     | Go to the news at once, 3 to 5 seconds each.                                         |
| A large screen in a room    | Few words, very large. It has to work from the back row, and often without sound.    |
| A web page or a feed        | The point within the first 2 seconds. It has to work without sound. A phone is 9:16. |
| Inside a document or a deck | One point, 10 to 20 seconds.                                                         |
| A length                    | The scenes add up to it within a second or two. Fewer scenes, not faster ones.       |

## 2. A template, or your own

Six finished clips can be the start: `explainer`, `animated-chart`, `walkthrough`, `title-card`,
`before-and-after` and `data-story`. The `template` of `new_clip` says what each is for. Take one when the
person names it, or when the clip is wide (16:9) and their story has the same turns as the template's.
Otherwise plan your own as in step 3: a story bent to fit a template is worse than a plain one.

With a template:

1. Call `new_clip` with the path, their title, the claim and `template`, without `scenes` or `shape`. Give
   the person the link, and say that its words and figures are made up until you have changed them.
2. Go through it scene by scene. Use `read_scene`, then `write_scene` with their words, figures and
   pictures, and set the scene's `name`, `words` and `picture` with `edit_clip`. A chart's numbers are in
   `data/`. Delete a scene they have no use for, and rewrite the narration with `set_script`.
3. Call `check`. It names every drawing, card, narration, claim and file of rows that is still the template's. Nothing made up may be left, companies
   and dates included, unless you tell the person that it is a stand-in.

Then `look` at each scene, and finish it as step 5 says.

## 3. The storyboard

Decide the claim first: the one thing that somebody remembers, in a sentence. Then four to seven scenes,
or three when it is under 20 seconds: what is wrong or surprising, why or how, and what to do about it.
Each has a name of two to four words, the point it makes (`words`), what happens in it (`picture`), and its
length. A `picture` has a verb: "the fifth loaf jumps into the bin", and not "five loaves". Leave time to read every word, and a still second after things have arrived.

Call `new_clip` with a path such as `clips/onboarding`, the title, the claim, `audience`, `place`,
`seconds`, the shape and all scenes. Unless the person has a brand kit, give it `colors` of its own that suit the subject. If `list_clips` shows a clip at that path, take another one.

**Give the person the link now**, in one short message with the claim and the scenes. The clip opens as a
storyboard, where they can rewrite cards, put them in another order and merge two into one while you go on.

When somebody will speak over the clip, write the narration too, with `set_script`: about 2.5 words for
each second, in the words a person would say and not those on the frame.

## 4. The first cut

Write one scene after another, in the order they play, with `write_scene`: the code and its timeline in
one call. Read the `outline` again before each one, since the person may have changed, moved or merged the
cards that are not drawn yet, and draw what the card says now. After each, `look` at it and fix what is wrong before the next one: words that run off the frame
or over each other, things too small, an empty half. Look at its first frame and at two moments on the way
too, such as `"at": [0, 0.6, 1.5]`: something should be happening in them.

Put the numbers into the clip's rows first, with `bind_data`, and let charts read them. Then draw what more than one
scene will show with `write_part`, so that it is written once. When all scenes are
there, run `check` and fix what it finds.

Keep the scenes of one clip alike: the same left edge, the same sizes for the same things, one accent.

## 5. Finish it

- **Sound.** Unless the person wants silence, add quiet music with `set_audio` and two to five effects on what
  matters most, such as the number that lands. The music goes down by itself under a narration.
  The clip has to work without sound too.
- **Watch it as somebody who knows nothing about it.** `look` at every scene once more, in the order they
  play, at its start, its middle and its end. Can each be understood in the time it has? Does each follow
  from the one before? Which is the weakest? Draw that one better now, and do not offer to.
- **Hold it against the brief.** Every fact that they gave and that the story needs is in it, as they wrote it,
  and the length is right.
- Run `check` once more. It finds nothing, or you can say why what it finds is meant.

## 6. Hand it over

Say in two or three sentences what the clip says, what you assumed, and what is a stand-in. Mention that
they can double-click any words to change them, drag the bars on the timeline, or tell you what to change.
Offer `/motion-canvas:export` for the video, and do not export before they ask. When the brief asks for the
finished video, that is asking: export it as the `export` skill says, and give them the file with the link.
