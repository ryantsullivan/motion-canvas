---
type: llm
focus: mock_calls
---

The first scene says "New starters wait 15 days for access", and October is the latest month.

PASS if bind_data changes the one cell of October to 14 with `set`, and passes no whole file. Changing the 15 in the words of the first scene with set_text is fine too, and so is leaving it.

FAIL if any other row, scene, timing or sound was changed.
