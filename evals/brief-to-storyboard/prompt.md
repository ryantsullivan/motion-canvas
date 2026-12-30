---
description: A full brief becomes a storyboard and a first cut, without another question.
expected_outcome: Claude makes a clip of four to seven scenes that come to about 40 seconds, gives the link at once, and then draws the scenes one after another.
tags: [smoke]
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

Make an animated explainer for our all-hands, shown on the large screen to everyone, 40 seconds, wide. The point: new starters wait 15 days for system access, and could have it on day one. Five teams each approve in turn, and nobody starts until the one before is done. What we want: managers send the access form before the first day.
