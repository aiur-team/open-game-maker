> Source: login kevinweaver2 · artifact "Aiur Quota-Waste Analysis" · https://claude.ai/artifact/QZ9H15EKfNt8JXbXc8MKvF · last version 2026-07-15 00:13:09 UTC. Converted from the artifact to Markdown on 2026-12-15 for agents that cannot open claude.ai artifacts.

EMPIRICAL FLEET ANALYSIS · CODEX SESSION LOGS

# Where the Aiur fleet's quota *actually* goes

Two months of real `~/.codex` rollout logs from this machine — every autonomous agent run, deduped and quota-weighted. On flat $200 Codex Pro + Claude Max plans the dollar cost is fixed; the real ceiling is the **weekly quota**, so "waste" means quota burned per unit of shipped work.

2026-05-18 → 2026-07-15
4,028 sessions · 252 tickets

[◐ theme]

| Agent sessions | Model requests | Quota-weighted cost | Cache hit rate |
|---|---|---|---|
| **4,028** | **217k** | **3.5B units** | **97.1%** |
| cold Codex threads | 216,703 round-trips | est. from rate-card ratios | 25.1B input tokens |

> **48%** — of all quota cost comes from just the **top 10 tickets** — a handful of hard, thrashy tickets dominate the bill.

> **47%** — burned on a **single day** (Jul 14) — 16 agents on `terra:xhigh`. Effort × concurrency compounds fast.

## Where the quota goes
*quota-weighted · rate-card ratios*

Weighting each token by its quota cost (cached input ×0.1, fresh input ×1, output ×6 — Codex rate-card ratios). The fleet is **97% cache-hit**, yet the sheer volume of context *re-sent across 216,703 requests* makes cached re-send the largest line. Fresh generation (output + reasoning) is only a tenth.

| Component | Units | Share |
|---|---|---|
| Cached re-send | 2434M | 69% |
| Fresh input | 723M | 21% |
| Output ×6 | 364M | 10% |

## Biggest waster tickets
*top 14 by quota-weighted cost*

Ranked by quota cost. **Real feature tickets** in blue; test/synthetic fixtures in grey (deliberately re-dispatched — not waste). Badges show how many **separate cold dispatches** each ticket took. Hover a bar for the token breakdown.

| Ticket | Title | Cost (M units) | Dispatches | Model:effort | Requests | Output | Reasoning | Test |
|---|---|---|---|---|---|---|---|---|
| #1091 | BO-002 — Fetch GitHub planning graph | 420.5 | 85× | terra:xhigh | 23,989 | 7.3M | 3.4M | |
| #1162 | Prevent operator-turn wedging workers | 203.7 | 10× | sol:xhigh | 11,565 | 2.8M | 1.2M | |
| #1109 | DASH-002 — Recover run membership | 201.1 | 20× | terra:xhigh | 11,622 | 4.0M | 1.8M | |
| #1151 | Prevent self-comments evicting CI wait | 181.9 | 22× | terra:xhigh | 10,463 | 3.3M | 1.5M | |
| #1161 | P1 — Workspace reprovisioning fix | 154.1 | 18× | terra:xhigh | 8,456 | 2.9M | 1.3M | |
| #877 | Close the CI feedback loop | 149.3 | 32× | terra:xhigh | 6,615 | 2.3M | 1.2M | |
| #1097 | BO-010 — DOM/SVG layout adapter | 121.3 | 14× | terra:xhigh | 6,094 | 2.2M | 1.1M | |
| #101 | test:event-flow:3 | 94.8 | 155× | 5.5:high | 7,800 | 2.1M | 462k | TEST |
| #100 | test:event-flow:2 | 79.5 | 182× | 5.5:high | 7,176 | 1.9M | 651k | TEST |
| #1096 | BO-009 — Vendor layout worker | 77.9 | 30× | terra:xhigh | 4,280 | 1.5M | 727k | |
| #901 | T-043: app wave 2 | 77.6 | 7× | terra:high | 3,187 | 322k | 95k | |
| #1090 | DASH-018 — Provider-account identity | 64.6 | 33× | terra:xhigh | 3,428 | 1.3M | 675k | |
| #99 | test:event-flow:1 | 58.9 | 169× | 5.5:mix | 6,077 | 1.4M | 463k | TEST |
| #833 | T-046: opencode slot | 57.6 | 8× | 5.5:high | 2,890 | 270k | 89k | |

(Dispatch badges of 20× or more are highlighted as hot.)

## Cost per session, by model · effort

Same work, wildly different price. A `terra:xhigh`/`sol:max` session costs **20–40×** more quota than the `gpt-5.5:high` that ran most of the fleet.

| Model:effort | Cost per session (M units) | Sessions | Total cost (M units) |
|---|---|---|---|
| sol:xhigh | 8.73 | 28 | 244.4 |
| sol:max | 7.99 | 46 | 367.3 |
| terra:xhigh | 4.53 | 353 | 1599.9 |
| terra:high | 4.19 | 89 | 372.8 |
| terra:medium | 3.41 | 4 | 13.6 |
| luna:medium | 2.60 | 6 | 15.6 |
| sol:medium | 2.15 | 64 | 137.8 |
| 5.5:high | 0.22 | 3423 | 755.4 |

## Re-dispatches per ticket

A new rollout = a **cold thread** (no resume). 39 tickets were dispatched 10+ times — each cold restart re-pays first-turn overhead and often re-runs planning.

| Dispatches | # tickets |
|---|---|
| 1 | 100 |
| 2 | 43 |
| 3 | 22 |
| 4-5 | 16 |
| 6-9 | 32 |
| 10+ | 39 |

## Daily quota burn
*quota-weighted cost units · by day*

One saturation day — **Jul 14**, 16 agents on `terra:xhigh` — burned **47% of the entire two-month total**. Note the inversion: May 21 ran **895** sessions for 44M units; Jul 14 ran **330** for 1,665M. Concurrency didn't explode — cost-per-session did.

(Area chart; Jul 14 marked "Jul 14 · 1,665M".)

| Date (2026) | Cost (M units) | Sessions |
|---|---|---|
| 05-18 | 50.4 | 25 |
| 05-19 | 5.2 | 92 |
| 05-20 | 6.3 | 162 |
| 05-21 | 44.7 | 895 |
| 05-22 | 83.4 | 748 |
| 05-23 | 124.5 | 542 |
| 05-24 | 34.4 | 161 |
| 05-25 | 70.6 | 151 |
| 05-26 | 56.4 | 51 |
| 05-27 | 24.9 | 98 |
| 05-28 | 35.5 | 75 |
| 05-29 | 22 | 35 |
| 05-30 | 0.3 | 3 |
| 06-09 | 9.1 | 14 |
| 06-10 | 4.3 | 9 |
| 06-11 | 6.7 | 42 |
| 06-12 | 6.9 | 35 |
| 06-13 | 1.9 | 14 |
| 06-14 | 5.4 | 27 |
| 06-15 | 0.6 | 4 |
| 06-16 | 4.2 | 6 |
| 06-17 | 0.6 | 9 |
| 06-23 | 12.5 | 26 |
| 06-24 | 17.3 | 32 |
| 06-29 | 17.9 | 15 |
| 06-30 | 21.1 | 28 |
| 07-07 | 18.7 | 26 |
| 07-08 | 22 | 22 |
| 07-09 | 116.7 | 121 |
| 07-10 | 510.3 | 104 |
| 07-11 | 111.2 | 27 |
| 07-12 | 292.8 | 57 |
| 07-13 | 117 | 41 |
| 07-14 | 1665 | 330 |
| 07-15 | 0.1 | 1 |

## Requests per session

**628 sessions** ran 70+ model requests — each re-sending a growing context. Long sessions are the cached-re-send engine.

| Requests | # sessions |
|---|---|
| 1-5 | 1235 |
| 6-10 | 609 |
| 11-20 | 847 |
| 21-40 | 465 |
| 41-70 | 244 |
| 70+ | 628 |

## What this points to

The data confirms the spike's conclusion: the biggest levers aren't the token-tools — they're **cutting cold re-runs and matching effort to the task**.

**L1 — Kill cold re-runs on rework** · *HIGH · low*
#1091 took **85 cold dispatches**; add an `issue.state=="rework"` branch to `turn_prompt.ex` so a rework doesn't re-run brainstorm+plan, and preserve the Codex rollout so resume hits instead of a cold thread.

**L2 — Tier reasoning effort by complexity** · *HIGH · config*
`terra:xhigh` is 9% of sessions but **45% of cost**. Drop trivial tiers off xhigh/max; keep heavy effort for regression-sensitive work only.

**L3 — Cap turns & context growth** · *MED · config*
Cached re-send is **69%** of weighted cost — driven by 70+ requests/session. Lower `max_turns`, and keep full test/log output out of the thread.

---

**Method.** Parsed 4,028 `originator=aiur-orchestrator` rollout files under ~/.codex/sessions (2026-05-18–2026-07-15). Per session = final cumulative `total_token_usage` (monotonic; dedup-safe within a file; `multi_agent_mode=explicitRequestOnly`, so no cross-file subagent double-count). Quota-weighted "cost units" estimate fresh input ×1, cached ×0.1, output ×6 (Codex rate-card ratios) — directional, not billed dollars, which are flat on the $200 plans. Interactive figures; hover for detail.
