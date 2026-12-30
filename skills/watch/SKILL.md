---
name: watch
description: >-
  Stay with the motion canvas and handle each comment sent to the AI as it arrives, until a quiet spell or
  the person says stop. Use when the person asks you to watch, wait on or stay with the canvas, or types
  /motion-canvas:watch. Comments reach the session without it wherever hooks can run.
argument-hint: '[clip, or nothing for every clip]'
---

# Watch the canvas

Load the `motion-canvas` skill first if it is not loaded. Its section on comments says how to handle one.

What to watch: $ARGUMENTS

Tell the person in one line that you are watching, and that Escape stops it. When they do stop it, call
`get_feedback` with their next message, since the wait they interrupted can still take a comment for up to a
minute. The rounds:

1. Call `get_feedback`, with `path` when they named a clip, and handle what already waits.
2. Call `await_requests {timeout_sec: 60}`, with the same `path`. It gives each comment once, so finish
   every one it hands you.
3. Handle each in the order it came, and answer in its thread. Write nothing in the session for it: the
   thread is where they look.
4. Go back to 2.

Stop after 15 empty waits in a row, or when they say so. Then say in one line what you handled and what still
waits on their answer.
