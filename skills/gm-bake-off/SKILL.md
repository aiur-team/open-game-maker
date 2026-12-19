---
name: gm-bake-off
description: Load for any bake-off, A/B or multi-arm comparison of models, tools, skills or workers (a `bake-off` label, an "arm", "compare X vs Y", a scored trial). Every arm records the same metrics in an arm.json, the spend stays inside a declared budget, and one final card shows the arms side by side with their model, labelled tools, time, tokens, cost and trade-off.
---

# Bake-off

Kevin, 2026-12-19: "let's additionally improve our bake off skill to always include metrics like model, tools, time,
tokens, cost, and labeling the tools so agents and the reviewer has a sense of trade offs." This skill is the one
contract every bake-off follows; domain guides (3D→2D in [gpu-bakeoff](../gm-sprite-forge/references/gpu-bakeoff.md),
the game UI trial in `docs/meta/game-ui-bakeoff.md`) add their own inputs and scoring on top of it.

## Contract

1. **Set it up.** One folder per bake-off (outside the repo for media: `assets-local/review/pr-looks/<slug>/`) holding
   `bakeoff.json` (`{"title": "Goblin boss", "budget_usd": 2}`) and one folder per arm named after the arm. Every
   subfolder is read as an arm, so keep shared references elsewhere. Keep it small: compare masters,
   skip derivatives (preference `mock-bakeoff-size`). Every arm gets the same inputs, references, camera and scorer;
   only the thing under test differs.
2. **Budget first.** `budget_usd` is the total real USD across every arm; it defaults to 0. Paid calls run only through
   a ledgered route that refuses a call before sending it when it would pass the budget: `fal3d.py` with
   `OGM_BAKEOFF=<bake-off folder>` (write `budget_usd` before the first arm: without it every paid call is refused), or
   the [mock broker](../gm-image-mock/references/broker.md)'s bake-off caps. An arm that needs an account, a purchase or a
   new provider key does not run: record it `needs-kevin` with the exact price, and put it in the workpad under
   `Needs Kevin:`. Never add a provider key.
3. **Record every arm.** Each arm writes `<arm>/arm.json` as it finishes: [arm record](references/arm-record.md)
   (model, labelled tools, wall and active time, tokens, USD cost, outputs, trade-off). Take the numbers from their
   source, never from memory: tokens from the worker rollout's usage, USD from each `FAL_DONE ... usd=` line `fal3d.py`
   prints or the broker's per-image record, times from the arm's start and end stamps or `render.json`. A failed or skipped arm keeps
   its record with the reason; nothing drops out of the table.
4. **One card.** Arms post no creator cards between rounds. When every arm has a record, build the table and the card
   with `gm bakeoff table <folder> --card <folder>/card.json`: it refuses a record missing a required field and a
   table whose real spend passed the budget, labels each arm's media with its metrics row
   (model · tool chips · time · tokens · $ · trade-off) and adds the total-spend line. Mark each media output
   `"card": true` in its arm record. Add the domain score (parity, `score.py`) to the arm's `tradeoffs` line, and post
   the round as [gm-design-review](../gm-design-review/SKILL.md) says: the card folder under
   `assets-local/review/pr-looks/` is what the review relay shows.
5. **After the verdict.** Record each tool's Like or Dislike in
   [external-resources](../gm-core/references/external-resources.md) as its ranking rule says, with the arm's metrics
   row in the feedback, and update the routing row the bake-off decided.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
