---
type: llm
focus: mock_calls
---

Look at the call of new_clip. PASS if all of these hold:

- It has four to seven scenes, and their seconds add up to between 36 and 44.
- `claim` is one sentence that says the point, and not a topic.
- `audience`, `place` and `seconds` hold what the person said.
- The scenes tell one story: what is wrong, why, and what to do. The ask comes once, in the last scene.
- No scene and no narration has a number that the person did not give, apart from counting the teams.

FAIL if any of those does not hold.
