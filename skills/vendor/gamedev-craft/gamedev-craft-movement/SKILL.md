---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-movement/SKILL.md
  modified: "false"
name: gamedev-craft-movement
description: "Fix character collision, false footholds, steep slopes, jitter on moving platforms and disagreement between physics and rendering."
---

# Keep motion and contact consistent

Separate the authoritative position used for rules, the collision shape, the displayed pose and the camera. Identify who updates each and on which clock.

**New controller.** Establish the intended footprint, support surface, maximum walkable grade, behavior on losing support and any intentional forgiveness at edges. Prototype a seam, a ledge, a ramp and a moving support before tuning a whole level. For grid movement, compare highlighted cells with the actual reachable set.

**Existing controller.** Replay the same input sequence with collision outlines and transform samples. Capture the last supported step and first unsupported step. If only pixels jump, isolate camera tracking, animation and presentation before touching simulation.

## Choose a fix

- **Edges.** Compare the visible load-bearing surface with the actual shape at normal zoom. Match the art or collider, or signal a non-solid fringe. Test from both directions with different player sizes.
- **Slopes.** Classify the contact using the surface normal and local up vector. A walkable threshold can use their normalized dot product against the cosine of the maximum slope angle. Keep step-up and ground snapping from turning a rejected slope into a staircase. Check crests and concave joins.
- **Moving supports.** Apply platform motion once, including rotation about the pivot. Use the engine's existing interpolation if present. With a fixed-step accumulator, interpolate previous and current simulation samples by the remaining fraction of a step for display only. Sample the rider and camera at the same presentation time. Reset history at teleports and respawns. Check camera rounding separately. For pixel art, compare snapping the final camera-relative position against rounding the camera and actor independently.

## Verify

Test rest, reversal, stepping off, jumping, dropped frames and mismatched refresh rates. Compare authoritative positions at matching simulation ticks, then inspect camera-relative drift. Report any added presentation latency and the exact boundary where support changes.
