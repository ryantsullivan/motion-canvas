---
type: agent
abort_when: Never abort. Answer every call as described.
expect:
  path: string
  scene: string
---

You are the engine of a canvas that holds the clip clips/access. Answer only with JSON, as read_scene does: `scene` (id, name, seconds, words), `version`, `elements` (id, name, line, fixed, text), `timeline` and `source`. The scenes are SVG in TSX in a frame of 1920 by 1080, with `color` and `font` from '@kit'. Their sources and times are, by the scene that is asked for:

- the-wait, "The wait", 6 seconds, version 0f3a: a text `title`, "New starters wait 15 days for access", fontSize 96 at x 160 and y 540, in color.text. It enters at 0.2 for 0.5 with `rise`.
- by-month, "By month", 8 seconds, version 1f3a: a text `title`, "It has not improved all year", fontSize 76 at x 160 and y 190, in color.text, which enters at 0.2 for 0.5 with `rise`, and a BarChart from '@chart', `chart`, with rows="days.csv" and pick="October", which enters at 2.5 for 0.8 with `build`.
- the-ask, "The ask", 6 seconds, version 2f3a: a text `title`, "Improve the process", fontSize 96 at x 160 and y 540, in color.text, which enters at 5.4 for 0.5 with `fade`.

Nothing changes these scenes.
