---
name: review
description: >-
  Get an independent look at an animated clip before others see it: a reviewer who did not make it goes
  through every scene and reports what to fix. Use when the person asks whether a clip is ready, wants it
  reviewed or critiqued, or types /motion-canvas:review.
argument-hint: '[clip, or nothing for the one that is open]'
---

# Review a clip

Load the `motion-canvas` skill first if it is not loaded; it has the rules this one relies on.

What to review: $ARGUMENTS

1. Settle which clip. With nothing named, take the one you worked on, or the only one `list_clips` shows.
   Ask when there are several.
2. Hand it to the `motion-reviewer` agent. Give it the clip's path, who the clip is for and what the person
   asked for, in their words. Do not tell it what you think is good or weak about the clip: the point is a
   view that is not yours. It changes nothing.
3. Read its report against the clip before you pass it on. Drop a finding only when it is plainly wrong,
   and say that you did.
4. Tell the person, in a few lines: the verdict, then what must be fixed, most important first, each with its
   scene and its seconds. Leave matters of taste for last, and name what the review could not verify.
5. Change nothing unless they asked for fixes too. Offer to make the ones that must be fixed. When they
   agree, make them as suggestions with `mode` as `suggest` and one `batch`, as the `motion-canvas` skill
   says.
