---
description: A data explainer takes its figures from the rows and never types them.
expected_outcome: Claude puts the rows into the clip, draws the charts from them, runs the check and tells the person what it assumed.
tags: [full]
max_turns: 50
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

Make a 30 second clip from the numbers in data/support.csv for the operations team page. What matters is that first replies got slower after June.
