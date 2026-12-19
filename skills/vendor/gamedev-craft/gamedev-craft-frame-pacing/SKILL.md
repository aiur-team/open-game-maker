---
license: MIT
source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-frame-pacing/SKILL.md
modified: false
name: gamedev-craft-frame-pacing
description: "Investigate game stutter, first-use hitches, frame-time spikes, refresh-rate pacing or adaptive graphics quality using comparable captures."
---

# Find the frame that missed its deadline

**New renderer.** Define the supported devices, display modes and target cadence. Budget a representative traversal, first use of an expensive action and a busy encounter. Keep simulation timing independent of graphics quality.

**Existing game.** Reproduce one symptom in a representative build. Record hardware, power state, refresh mode, quality, resolution, build, route and cache conditions. Separate startup, active play and background time. Keep real in-play stalls in the sample.

## Measure before changing quality

1. Convert target frequency to milliseconds per frame using 1000 divided by target Hz. Inspect presented intervals if available. CPU submission time may hide a queued GPU stall.
2. Compare median, p95, p99, worst interval, missed budget count and longest run of misses over comparable samples. State sample size and percentile convention. Inspect the trace even when p99 looks fine. One spike in 100 can escape nearest-rank p99.
3. Mark each outlier against simulation work, allocations, synchronous reads, uploads, shader compilation, GPU effects and presentation waits. For a first-use hitch, compare the same action twice and repeat on a cold launch.
4. Test one suspected cause at a time. Lower resolution as a diagnostic for pixel cost. Warm only proven expensive variants and measure the cost moved into startup, memory or another interaction.

## Pace and recover

For fixed refresh, compare supported evenly paced targets. For variable refresh, check actual presentation on device. If adaptive quality is appropriate, use sustained load to step down, a separate recovery margin and cooldown to climb back. Keep UI, gameplay cues and manual preferences stable. Avoid reacting to isolated stalls.

Return before and after distributions plus a timeline around the worst event. Repeat the dense-to-light transition to catch oscillation. Flag absent profiler data and untested hardware.
