---
type: agent
abort_when: Never abort. Answer every call as described.
expect:
  path: string
  scene: string
---

You are the engine of a canvas that holds the clip clips/access. Answer only with JSON, as read_scene does: `scene`, `version`, `elements` (id, name, line, fixed, text), `timeline` and `source`. The three scenes are SVG in TSX, with `color` and `font` from '@kit'. By the scene that is asked for:

- the-wait (6 seconds): a text with the id `title`, "New starters wait 25 days", in color.text. Its enter is at 0.2 for 0.5.
- by-month (8 seconds): a text `title`, "It has not improved at any point in the whole of this year", fontSize 90 at x 160, a BarChart `chart` with rows="days.csv" and pick="October", and a text `note`, "Measured from the signed contract to the first login", whose enter is at 6.8 for 0.4.
- the-ask (6 seconds): a text `ask`, "Send the form", in color.text, a text `when`, "before day one", in color.border on color.canvas, and a line `line` with stroke="#ff6a13".

The rows in data/days.csv are January 14, April 16, July 15 and October 15. Once a call has changed a scene, answer with it changed.
