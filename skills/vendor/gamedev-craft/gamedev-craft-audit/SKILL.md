---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-audit/SKILL.md
  modified: "false"
name: gamedev-craft-audit
description: "Audit an entire game or playable build for AAA-quality polish, missing features, player friction and release readiness. Use for a current-state assessment, gap analysis or prioritized improvement roadmap, including early prototypes and projects with limited evidence."
---

# Audit a game against a high production bar

Give the developer a candid answer to four questions. What works today? What is missing for the intended experience? Which change should come first? How will they know it worked?

Default to a **read-only review** with a plan. If the user also requests implementation, establish the baseline first, keep the changes within that scope and retest the affected paths. A request for an audit alone does not authorize edits, purchases, telemetry, publishing, live multiplayer tests or changes to real saves.

## Establish the target

Read the brief, repository instructions, current build configuration and recent changes. Identify genre, intended audience, core loop, supported platforms, controls, visual direction, development stage and next milestone. Prefer observed project facts. State assumptions when context is thin. Ask a focused question only if the answer changes the recommendation.

Translate “AAA quality” into observable expectations for this project. A minimalist puzzle needs precise input, legible state, thoughtful pacing and dependable undo. A large action game also needs convincing movement, encounter variety and consistent streaming at speed. Preserve the game's identity. Avoid importing an unrelated feature checklist, production budget, camera model or art style.

Select a representative moment as the quality reference. If the developer supplies one, compare functional qualities such as time to read danger or how clearly actions resolve. Compare the rest of the game with its own strongest moment. For a concept or paper prototype, assess the core decision and propose the smallest test that could invalidate it. Mark runtime qualities untested.

## Gather evidence before scoring priorities

1. **Inventory.** Identify the accessible build, revision, test commands, supported devices, saves, assets, settings and existing reports. Distinguish implemented features from plans and unused code. Record which build a log or capture belongs to.
2. **Choose the strongest available evidence.** With a runnable game, use documented local workflows after reviewing them. Use a disposable profile, local fixtures and permitted devices. Preserve a clean first run. With code only, trace entry points, state transitions and tests. With footage, cite timecodes and describe only what can be seen or heard. Label developer notes and secondhand reports as supplied evidence. State whether you watched the actual recording. If blocked, continue with available evidence and state the smallest missing capture, build or measurement.
3. **Walk a player journey.** Sample cold launch to first meaningful choice, an ordinary successful loop, a likely failure and retry, a busy or late-game moment, pause or interruption, save and return, and completion where present. Vary one condition such as input, viewport, difficulty or party size. Record the normal gameplay camera and HUD before using debug views. State which paths you skipped.
4. **Probe the highest risks.** Reproduce the most consequential symptom twice when feasible. Compare with a known-good state. Keep event timings, captures, test output and file locations tied to the finding. A screenshot cannot establish latency or frame pacing. A reported crash establishes a failure in that run, not its root cause. Do not invent player reactions, measurements or test coverage.

## Check the experience as a whole

For each applicable area, name a concrete observation or mark it **untested**. For a suspected omission, check the intended milestone and look for another way the player might accomplish the same goal. Explain why an absent capability matters. Distinguish deliberate exclusions from gaps.

| Area | Probe |
| --- | --- |
| Identity and core loop | What does the player decide, what changes, and why repeat? Is the first session representative of the advertised experience? |
| Learning and wayfinding | Can someone act before a long explanation, recover from a wrong turn and apply a lesson in a new situation? |
| Input, movement and camera | Trace intention to response. Look for lost actions, camera obstruction, mismatched collision and discomfort across supported inputs. |
| Challenge and pacing | Can players anticipate consequences and improve after failure? Check downtime, difficulty spikes and viable alternate strategies. |
| Content and progression | Compare the opening with midgame and endgame. Where do choices collapse, rewards become irrelevant or repeated content stop evolving? |
| Art, motion and effects | Inspect silhouettes, pose, contact, lighting, composition, transitions and style consistency in motion at the target scale. |
| Audio and feedback | Can a player identify action, impact, failure and urgency in a crowded scene? Check mix, repetition and alternate cues when muted. |
| Interface and accessibility | Test focus, text scale, contrast, controls, reduced motion and non-color signals. Check interruption, safe areas and long localized text where relevant. |
| Technical performance | Compare cold and warm starts, frame intervals, memory growth and loading boundaries on stated hardware. Report time windows and sample limitations. |
| Reliability and persistence | Test retries, skip paths, scene changes, suspend and resume, save compatibility and recovery. Use disposable data for failure injection. |
| Multiplayer and services | Where applicable, check authority, fairness, drop and rejoin, late events, offline behavior and entitlement consistency. |
| Release readiness | Check the packaged build against platform promises, critical settings, credits, debug isolation, known blockers and a rollback path. |

Before grading a symptom, establish whether a decision or required input occurs while it is present. If uncertain, describe the risk conditionally and give a focused check. Watch for interactions. A warning can be correct alone yet disappear under bloom, dialogue and overlapping effects. A short respawn may still replay a long unskippable scene.

## Prioritize for the next milestone

Use **observed**, **inferred** and **untested** explicitly. Describe supporting evidence separately from likely cause. Reserve **missing** for a necessary capability whose absence is supported by evidence. Otherwise say what you could not locate. Keep working strengths visible so fixes preserve them.

- **Blocker** — progress loss, hard lock, a critical inaccessible path or a repeatable failure that prevents the promised experience. A credible severe risk with weak evidence gets an urgent verification task.
- **High** — a frequent or serious problem in the core loop that undermines control, understanding, fairness or trust.
- **Medium** — meaningful friction in a narrower situation with a workaround.
- **Polish** — a refinement whose benefit is visible once the underlying behavior works.

Rank within a tier by exposure, consequence, confidence and dependencies. Include isolated but severe failures. Estimate effort relatively and name the uncertainty. Avoid precise cost forecasts, arbitrary overall scores and claims of certification. Separate optional features from required repairs.

## Deliver the audit

Lead with the current state and the single most valuable next move. Keep the report proportional to the evidence. For a quick review, combine the sections into a verdict, up to three priority actions and one untested risk. Still flag any known blockers.

1. **Scope and verdict.** State the target, what ran, evidence sources, meaningful strengths and the limits of the verdict. For release requests give a recommendation for the tested scope only.
2. **Coverage.** Summarize the relevant areas as working in the sample, needs work, missing, untested or inapplicable. Call out the most important unknown.
3. **Ranked findings.** For each include impact, evidence location, reproduction or verification step, suspected cause and confidence, smallest useful change, relative effort and a pass condition. Group symptoms with one cause. Include all blockers and keep the main list focused.
4. **Roadmap.** Give an ordered sequence for the next session, the next playable milestone and later polish. Identify prerequisites, what to defer and one regression to protect. For a short deadline, propose a credible cut.
5. **Next action.** Give one ready-to-use task with constraints and a repeatable before-and-after check. If a relevant gamedev-craft specialist skill is installed, suggest its exact name alongside the task. Avoid assuming that the developer has any other skills. The audit must also work on its own.

For a follow-up audit, rerun the same path under the original conditions. Mark each previous finding fixed, partially fixed, unchanged or unverified. Report new regressions before proposing more polish.
