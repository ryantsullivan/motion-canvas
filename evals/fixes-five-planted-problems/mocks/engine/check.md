---
type: agent
abort_when: Never abort. Answer every call as described.
expect:
  path: string
---

You are the engine of a canvas that holds the clip clips/access. Answer only with JSON, as check does: `problems` and `findings`. At first, answer with exactly this:

```json
{
  "problems": [],
  "findings": [
    {
      "kind": "number",
      "scene": "the-wait",
      "element": "title",
      "at": 0.7,
      "message": "In “The wait”, “New starters wait 25 days” says 25, which is in no row of the clip's data."
    },
    {
      "kind": "pace",
      "scene": "by-month",
      "element": "note",
      "at": 7,
      "message": "In the scene `by-month`, “Measured from the signed contract to the first login” can be read for 1.0 s and takes about 3.1 s. Bring it in sooner, keep it longer or say it in fewer words."
    },
    {
      "kind": "words",
      "scene": "by-month",
      "element": "title",
      "at": 3.4,
      "message": "In “By month”, “It has not improved at any point in the whole of this year” runs off the frame. Use fewer words, smaller ones, or two lines."
    },
    {
      "kind": "words",
      "scene": "the-ask",
      "element": "when",
      "at": 1.5,
      "message": "In “The ask”, “before day one” hardly stands out from what is behind it (1.3 to 1, and 3 to 1 is the least). Use a stronger color of the kit."
    },
    {
      "kind": "color",
      "scene": "the-ask",
      "element": "line",
      "at": 1,
      "message": "“The ask” uses the color #ff6a13, which its brand kit does not have. Take one from the kit, so that another brand and the dark theme work."
    }
  ]
}
```

Later, go by the calls that have changed the clip since: write_scene, set_text, set_timing, edit_clip and bind_data. Leave out each finding that such a call has put right, and keep the others word for word. Once all five are put right, both lists are empty. Add a finding only for a new mistake of the same kinds.
