---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-audio/SKILL.md
  modified: "false"
name: gamedev-craft-audio
description: "Design a game mix, choose music, distinguish warning and reward sounds, or check audio attribution and streamer credits."
---

# Give each sound a job

**New soundscape.** Map each important event to what a listener should infer, its priority, its duration and a fallback for players who cannot hear it. Decide which layer leads in exploration, dialogue and danger. Silence can be the right response.

**Existing mix.** Reproduce the busiest relevant scene. Log emitted events and actual voice starts with timestamps. Solo the source, then the bus, then the full mix. A perceived double warning might be a second transient in the recording, a duplicate event or a delayed reflection. Fix it at the responsible layer.

## Tune by comparison

- Compare music candidates against the same scene at matched perceived loudness. Listen through the loop point and across transitions. Keep the candidate that supports pacing and leaves room for essential signals.
- Balance ambience under the chosen lead. Compare quiet and dense moments on representative speakers. Check peaks and masking separately. Use the project's loudness targets and measurement windows.
- Give related rewards a recognizable timbre. Distinguish variants through rhythm, contour or duration. When many land together, prioritize the information the player needs, retaining a visual record of each result.
- Trim accidental extra attacks with a clean fade. Test two legitimate warnings close together before adding a cooldown. Pair essential cues with visual or tactile alternatives.

## Credits and proof

Record title, creator, source, permission or license, required wording and modifications for each selected asset. Flag unknown rights before distribution. Generate in-game and copyable recording credits from the same data when relevant. Compare the copied text against what actually plays.

Return an event-to-cue list and the listening comparison. Check recognition without looking, then play muted to verify the alternate channel. If playback is unavailable, state which conclusions come only from code or signal analysis.
