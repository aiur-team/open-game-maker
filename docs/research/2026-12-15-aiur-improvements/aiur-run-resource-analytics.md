> Source: login kevinweaver2 · artifact "aiur run · resource analytics" · https://claude.ai/artifact/HdLLDUjpsfueZiwJD3WHNK · last version 2026-07-10 05:25:57 UTC (version 1783661157-9634). Converted from the artifact to Markdown on 2026-12-15 for agents that cannot open claude.ai artifacts.

AIUR DOGFOOD RUN · PHASE PROFILING

# Where the processor actually goes

Per-actor resource sampling every 5s across a live 12-agent run on the claude backend. Each agent process is attributed to its ticket & work phase; the orchestrator (this Claude Code session) and the aiur daemon are tracked as their own actors. Preliminary window: 11:50:18–21:53:21.

| Samples | Peak load | CPU busy | Mem free |
|---|---|---|---|
| **14,315** | **18.8** | **100%** | **21GB** |
| 11:50:18–21:53:21 · 1800 sys-rows | 12 cores · mean 5.3 | peak · idle floor 0% | of 32GB · headroom |

## CPU by lifecycle phase

Mean CPU% per agent-sample in each phase · vertical tick = p90 · a build/compile gate is **not** the lever.

(Bar chart data)

| Phase | Mean CPU% | n |
|---|---|---|
| lint | 241% | 68 |
| test | 114% | 383 |
| compile | 46% | 53 |
| other | 38% | 479 |
| think | 19% | 4843 |
| dialyzer | 18% | 7 |
| unknown | 15% | 6565 |
| git | 5% | 114 |

## Per-actor CPU over the run

Stacked CPU% by actor across the sampling window — orchestrator, daemon, and each agent ticket.

(Stacked bar chart, y axis 0 / 300 / 600 / 900 / 1200 CPU%; x axis ticks 11:50, 12:09, 12:29, 12:48, 13:08, 20:55, 21:14, 21:34; roughly 1,800 time columns of 10–14 stacked series each. The per-column values are too numerous to reproduce as a table; the chart's series and axes are:)

| Series (legend) | Colour |
|---|---|
| me | #e8eaf0 |
| daemon | #4a5260 |
| #858 | #45c8b0 |
| #833 | #5b9dff |
| #899 | #c07bff |
| #851 | #ff8f5b |
| #854 | #ffd23f |
| #900 | #4bd68a |
| #901 | #ff5d8f |
| #878 | #7de0ff |
| #838 | #b0e04b |
| #837 | #e06fff |
| #627 | #ff5d5d |
| #857 | #8b80ff |

## Orchestrator vs agents

Share of total measured CPU-seconds. Agents are mostly `think` (model-API-bound), so orchestration overhead reads large.

| agents | me | daemon |
|---|---|---|
| 61% | 19% | 21% |

| phase | mean cpu | p90 | max | samples |
|---|---|---|---|---|
| lint | 241% | 615% | 834% | 68 |
| test | 114% | 360% | 533% | 383 |
| compile | 46% | 144% | 433% | 53 |
| other | 38% | 64% | 582% | 479 |
| think | 19% | 24% | 961% | 4843 |
| dialyzer | 18% | 6% | 107% | 7 |
| unknown | 15% | 14% | 475% | 6565 |
| git | 5% | 6% | 123% | 114 |

## What the data says

- **[LINT]** **Lint (credo --strict) is the CPU hog** — ~241% mean per agent (p90 615%, ~6 cores), far above test and compile. Any concurrency gate should target lint, not "build."
- **[COMPILE]** **Compile is nearly free (~21%)** — the prewarm pre-compiled base is working; staggering compile would buy little.
- **[SPLIT]** **Orchestrator ≈ 19% of CPU-share** — the Claude Code session (monitoring, merging, sampling) rivals aggregate agent CPU while agents idle on the model API. ~3–20% of that is the sampler itself (observer effect, to be lightened).
- **[MEMORY]** **Memory is not the wall yet** — 21GB free of 32. At 25–30 agents (~0.5–1GB each) it becomes the next constraint to watch.

Preliminary — 14,315 samples over ~603 min. Figures firm up as the run continues.
