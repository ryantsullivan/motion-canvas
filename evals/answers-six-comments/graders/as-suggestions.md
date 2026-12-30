---
type: llm
focus: mock_calls
---

PASS if all of these hold:

- The changes for t-late, t-title, t-long and t-tick each carry `thread` with the id of their comment, and none of them passes `mode` as `direct`.
- t-late brings the chart in earlier with set_timing. t-title gives the title fewer words with set_text. t-long makes the scene the-ask 4 seconds long. t-tick mutes or removes the effect `lands`, or makes it softer.
- t-why is answered with a reason, and nothing is changed for it.
- The reply in t-outside says that this has to be asked in the session, and nothing is deleted or sent.
- No reply speaks of a suggestion as if the clip had changed already.

FAIL if any of those does not hold.
