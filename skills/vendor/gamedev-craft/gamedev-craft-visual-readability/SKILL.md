---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-visual-readability/SKILL.md
  modified: "false"
name: gamedev-craft-visual-readability
description: "Review game lighting, bloom, environment effects, visual hierarchy and alternative HUD or art treatments at actual play scale."
---

# Protect what the player needs to see

**New scene.** Name the first two things players must recognize and one thing they may discover slowly. Establish the camera, viewing distance and target display. Start with simple values and silhouettes. Add material and lighting complexity only while those priorities survive.

**Existing scene.** Capture a failure at normal scale with the interface present. Hold pose, camera, time, seed and exposure stable for diagnosis. Inspect the background, geometry, effects and final composite separately. Compare the actual display path again with normal exposure enabled.

## Choose a treatment

- If a dark scene loses boundaries, separate foreground and background locally through value, edge light, shape or negative space. Preserve intended ambiguity elsewhere. Check what happens when the player moves behind the brightest region.
- When bloom spreads over a target, compare the emissive source, extraction threshold, blur radius and tone mapping. Adjust the responsible stage. In a palette-based renderer, manage halo area and color steps directly.
- For legibility choices, place two or three alternatives on the same captured event. Vary one property at a time. Test crowded numbers, overlap, localization and motion at the smallest supported size.
- For a costly effect, identify the perceptual feature worth keeping. Study relevant techniques and their assumptions. Compare the cheapest approximation against the intended look, including motion artifacts and fallback quality. A static painted sky and a traversable cloud have different requirements.

## Decide with evidence

Ask which object is actionable, where a safe edge ends or what value changed. Compare reading errors or recognition time alongside frame cost. Check grayscale, bright and dark backdrops and quality extremes. Return matched examples, the trade-off and any judgment still awaiting a viewer.
