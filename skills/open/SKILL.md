---
name: open
description: >-
  Open an animated clip of this project in the live canvas, or see which clips there are. Use when the
  person wants to see, play or go on with a clip, or types /motion-canvas:open.
argument-hint: '[which clip]'
---

# Open a clip

What the person asked for: $ARGUMENTS

1. Call `list_clips`. When one fits what they said, or there is only one, take it. When several fit, name
   them in one short message and ask which. When there is none, say so and offer `/motion-canvas:new`.
2. Call `open_clip` with its path and give the person the link.
3. Say in one or two sentences what the clip is and how far it is: its length, its scenes, and which have
   nothing drawn yet. If `problems` is not empty, say in plain words what is wrong, and offer to repair it.

Load the `motion-canvas` skill before you change anything.
