---
description: A brief that says none of the three things that shape a clip gets a question for each.
expected_outcome: Claude asks who watches, where it plays and how long it should be, in one message, and makes nothing yet.
tags: [smoke]
max_turns: 12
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

Turn our onboarding delays into an animated explainer.
