---
description: A figure that changed is changed in its row, and nothing else is touched.
expected_outcome: Claude sets one cell of the rows and leaves the code, the timing and the other scenes as they are.
tags: [smoke]
max_turns: 30
timeout_seconds: 600
allowed_tools:
  - Skill
  - Read
  - Grep
  - Glob
  - mcp__plugin_motion-canvas_engine__list_clips
  - mcp__plugin_motion-canvas_engine__new_clip
  - mcp__plugin_motion-canvas_engine__open_clip
  - mcp__plugin_motion-canvas_engine__outline
  - mcp__plugin_motion-canvas_engine__read_scene
  - mcp__plugin_motion-canvas_engine__get_selection
  - mcp__plugin_motion-canvas_engine__edit_clip
  - mcp__plugin_motion-canvas_engine__write_scene
  - mcp__plugin_motion-canvas_engine__set_text
  - mcp__plugin_motion-canvas_engine__set_timing
  - mcp__plugin_motion-canvas_engine__set_captions
  - mcp__plugin_motion-canvas_engine__bind_data
  - mcp__plugin_motion-canvas_engine__set_script
  - mcp__plugin_motion-canvas_engine__set_audio
  - mcp__plugin_motion-canvas_engine__resolve_suggestion
  - mcp__plugin_motion-canvas_engine__get_feedback
  - mcp__plugin_motion-canvas_engine__reply
  - mcp__plugin_motion-canvas_engine__resolve
  - mcp__plugin_motion-canvas_engine__check
  - mcp__plugin_motion-canvas_engine__look
  - mcp__plugin_motion-canvas_engine__export
---

In clips/access, October is 14 days and not 15. The data team corrected it.
