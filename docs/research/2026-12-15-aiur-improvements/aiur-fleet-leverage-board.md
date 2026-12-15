> Source: login kevinweaver2 · artifact "aiur fleet · leverage board" · https://claude.ai/artifact/XKSbDfmSj7PPUcgfAc2rYK · last version 2026-07-24 05:34:18 UTC. Converted from the artifact to Markdown on 2026-12-15 for agents that cannot open claude.ai artifacts.

*aiur fleet · leverage synthesis · verified against HEAD*

# The needle moves on turns and re-runs — not tokens.

Two months of fleet runs, the three usage/CPU/quota artifacts, and a read of the current code, reconciled into one board. The billable unit is a **ChatGPT weekly quota**, so cost is denominated in **dispatches and whole re-runs**, not tokens. Most of the thrash fixes have already landed — the largest remaining win is switching on levers that ship **disabled by default**.

| Value | Label |
|---|---|
| 85 | **dispatches** to ship a feature that was functionally **done in 53 min** (#1091) · 20% productive |
| 47% | of the two-month quota cost burned on **one day** — Jul 14, effort×concurrency |
| 3 | high-impact circuit-breakers that are **built and enforcing but shipped OFF** |
| 0 | per-token tricks that **survived verification** under weekly-quota billing |

---

## A · The cost model, corrected

Auth is `auth_mode=chatgpt` with `OPENAI_API_KEY=null`: there is no per-token meter. This inverts the framing of the earlier quota artifact, whose `×0.1 / ×1 / ×6` weighting is a *dollar* proxy, not the quota ceiling. Under a weekly quota the ceiling is **turns and re-runs** — which is why every per-token idea below was investigated and struck.

> **What this rules out.** **Flex / `service_tier`** is a no-op without metered billing — the only tier reachable under ChatGPT auth is "fast," which costs **2–2.5× more**. Prompt compression and semantic response caching move *tokens*, which barely register. Prefix caching already works — turns 2–12 append to the same Codex thread.
>
> **What it points at.** Cutting wasted dispatches and whole re-runs. That is where the rest of this board lives.

---

## B · Anatomy of the waste — ticket #1091

BO-002 was functionally complete **53 minutes** after it went in-progress (first commit at 0:53). It then consumed **85 cold dispatches / ~420M quota-units**. This is the shape of the dominant waste — and it is structural, not model spend.

Chart (stacked bar: of 85 dispatches on #1091):

| Segment | Dispatches | Share | Detail |
|---|---|---|---|
| Productive — advanced acceptance | 17 | 20% | dispatches that advanced acceptance |
| No commit produced | 57 | 67% | dispatch produced no code at all |
| Zero-value commit (merge / lint) | ~11 | — | 7 pure git-merge, 4 lint/Dialyzer-only |

**85 → ~10** — Collapsing the drivers — **9 review rounds of one finding-class**, 4 lint/Dialyzer nit rounds, 12 short CI-wait evictions, 7 merge-only turns — projects this ticket to **~8–12 dispatches / ~60M units**.

---

## C · The leverage board

Ranked by leverage. Color is the **action each lever needs**, not its topic — the point is what to do next, not what it touches.

Legend: flip on (config) · build it · verify / unblock · landed & working · dead end — don't chase

| Rank | Lever | Dimension | Status | Effort | Impact (bar %) |
|---|---|---|---|---|---|
| 1 | Turn on the lifetime dispatch budget | thrash | flip on | 1 config line | 100 |
| 2 | Turn on complexity-scaled turn caps | turns | flip on | 1 config block | 88 |
| 3 | Collapse review rounds to finding-classes | turns | build it | medium | 82 |
| 4 | Unblock concurrency — merge the workspace race fix, ramp 8→15 | parallelization | verify | merge 1 PR | 80 |
| 5 | Build-lane parallelism, serialize the dashboard-ui clique | parallelization | practice | free | 66 |
| 6 | Rework-continuation & prior_work preservation | turns | landed | done | 60 |
| 7 | Partial-CI early-failure eviction ordering | turns | landed | done | 52 |
| 8 | Real-CPU load gating + AIMD recovery | cpu | landed | done | 48 |
| 9 | Effort / model routing tiering | token · low ROI | flip on | config | 30 |
| 10 | Actually invoke the affected-tests selector | turns · cpu | wire up | prompt | 40 |

### 1. Turn on the lifetime dispatch budget — `thrash`
**Status:** flip on · **Effort:** 1 config line · **Impact:** 100%

The 85-dispatch circuit-breaker is **built and enforcing** — it latches a structurally-stuck ticket and survives resets — but `max_dispatches_per_ticket` defaults to `0`, which the code comment explicitly documents as "disables the latch." Hitting the cap is the signal of a churning ticket, not one needing more turns.

*config → set `max_dispatches_per_ticket: 15–20` · dispatcher.ex:454 · agent.ex:91*

### 2. Turn on complexity-scaled turn caps — `turns`
**Status:** flip on · **Effort:** 1 config block · **Impact:** 88%

Landed with #1176 and wired to the `complexity:N` label, but ships as an empty map, so trivial tickets can reason without bound. Caps the per-turn ceiling by how hard the ticket actually is.

*config → `max_turns_by_complexity: {1:4, 2:8, 3:12, 4:20, 5:30}` · config.ex:190 · agent.ex:120*

### 3. Collapse review rounds to finding-classes — `turns`
**Status:** build it · **Effort:** medium · **Impact:** 82%

#1091 ran ~9 review rounds each surfacing 1–3 "new" findings — all nine were **one class** (make the untrusted-input boundary fail-closed + canonicalize identity). Dedup findings to their class and hand the agent the whole class once, instead of trickling them round by round.

*review pipeline — no landed mechanism · pairs with confidence-gated dedup*

### 4. Unblock concurrency — merge the workspace race fix, ramp 8→15 — `parallelization`
**Status:** verify · **Effort:** merge 1 PR · **Impact:** 80%

The practical ceiling is **race-bound, not CPU-bound**. The BO run held at max-agents 8 because a double-writer / workspace-corruption race fires at 15 (fix #1247). Land it and the fleet ramps to 15 immediately — the single biggest parallelization step available.

*verify current state of `#1247`; ramp gated on real-CPU idle%, not 1-min load*

### 5. Build-lane parallelism, serialize the dashboard-ui clique — `parallelization`
**Status:** practice · **Effort:** free · **Impact:** 66%

Proven discipline from the 54/54 BO run: dispatch across distinct build-lanes in parallel, but **serialize within `dashboard-ui`** — the shared `dashboard_live.ex` clique is the single worst churn driver on the repo. Costs nothing; prevents the most expensive class of merge thrash.

*operating practice · the on-repo ownership hotspot*

### 6. Rework-continuation & prior_work preservation — `turns`
**Status:** landed · **Effort:** done · **Impact:** 60%

The mechanism behind "don't re-run brainstorm/plan on rework." Landed and on: a rework/continuation dispatch reattaches the Codex thread and prepends short guidance instead of the full cold-start prompt. This was the top-ranked harness fix from the spike.

*landed — #1176 + #1179 (merged Jul 15) · turn_prompt.ex:42-95*

### 7. Partial-CI early-failure eviction ordering — `turns`
**Status:** landed · **Effort:** done · **Impact:** 52%

Previously one CI verdict became N per-job round trips (#1091 had 12/24 ci-wait episodes exit in 39–142s vs legit 261–491s). Now fixed: all three *incomplete* checks rank above *failed*, so a ticket only evicts once CI is genuinely terminal.

*landed — github_ci_poller.ex:242-247 (#1151)*

### 8. Real-CPU load gating + AIMD recovery — `cpu`
**Status:** landed · **Effort:** done · **Impact:** 48%

Dispatch holds when real CPU (vmstat id%, not 1-min load) is saturated, and the adaptive envelope ramps concurrency back up on measured headroom. On by default; the right substrate for lever 4's ramp.

*landed — #465 → #502 → #1045 · dispatch_policy.ex:64-178*

### 9. Effort / model routing tiering — `token · low ROI`
**Status:** flip on · **Effort:** config · **Impact:** 30%

Built (`routing`) but empty. Worth a floor — keep trivial tickets off the top tiers — but **not the jackpot**: verified real multipliers are ~1.4× (high) / ~3× (xhigh), not the folklore 8–15×. Note the config trap: `sol:max` is not a valid Codex effort, so a fleet "on max" is silently running `high`.

*config → `routing` · coding_agent.ex:260 · valid: minimal|low|medium|high|xhigh*

### 10. Actually invoke the affected-tests selector — `turns · cpu`
**Status:** wire up · **Effort:** prompt · **Impact:** 40%

Shipped: maps changed `lib/**/X.ex` to sibling `test/**/X_test.exs` so the pre-PR gate runs only affected tests, keeping full-suite log volume out of the thread. Value is usage-dependent — it only helps if the prompt/skill actually calls it.

*landed — `mix aiur.affected_tests` · affected_tests.ex*

---

## D · Dead ends — verified, don't chase

Each was investigated and adversarially verified during the token-reduction spike. They fail specifically because cost is weekly-quota, not per-token.

### ✕ OpenAI Flex / service_tier
A no-op without metered billing. The only tier reachable under ChatGPT auth is "fast" — which costs **2–2.5× more**. Guard against anyone setting `service_tier=fast`.

### ✕ caveman output compression
Claimed 65% reduction; verification found **~8.5%**, and it only compresses *output* tokens — which barely matter under quota. Dropped.

### ✕ Aggressive effort tiering
Community "8–15× effort multipliers" were overstated **2–5×**; real is ~1.4× / ~3×. A floor is fine (lever 9); a jackpot it is not.

### ✕ Prompt compression / semantic cache
Both move *tokens*. Under weekly-quota billing that is near-worthless, and prefix caching across turns 2–12 already works.

### ✕ ccusage as a meter
Overcounts subagent sessions by up to **91×**. Fine as a rough trend, wrong as a budget authority.

### ✕ Raising the thrash cap
Would let the biggest wasters run *longer*. Hitting the cap signals a churning ticket — latch it (lever 1), don't loosen it.

---

## E · What the analytics page should surface

The levers above are only actionable if the waste is visible in real time. These are the signals the operator dashboard should make first-class — the brief for the analytics page.

- → **Dispatches per ticket** + lifetime-budget headroom — the churn early-warning
- → **Productive-dispatch ratio** — commits-with-value ÷ dispatches
- → **Turns per ticket vs complexity** — is the cap doing anything?
- → **CI-wait episode durations** — short evictions surface a re-emerged poller regression
- → **Review rounds per PR** + distinct finding-classes — the collapse opportunity
- → **Per-actor CPU / lifecycle phases** — already sampled by `run_telemetry`
- → **Live concurrency vs real-CPU idle%** — headroom to ramp toward 15
- → **Weekly-quota used %** + burn rate — the true ceiling, one gauge

---

**Method.** Three research legs — current-code knob audit, build-order git history, and 30-day operator session history — cross-checked against HEAD of `aiur`. Load-bearing claims (dispatch-budget enforcement, CI-poller ordering, formatter↔Credo alignment, PR merge states) were re-verified in source, not taken from the artifacts.

**Corrections to the prior artifacts.** Cost weighting `×0.1/×1/×6` is a dollar proxy, not the weekly-quota ceiling; the `sol:max` effort row is mislabeled — `max` is not a valid Codex value, the fleet ran `high`.

**Verify before treating as done.** `#1247` workspace-race fix merge state; that dormant levers 1–2 are set in the config the live fleet loads.
