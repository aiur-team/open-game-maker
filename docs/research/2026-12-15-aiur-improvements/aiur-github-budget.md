> Source: login A · artifact "Where the GitHub budget goes" · https://claude.ai/artifact/B3qKuoN9BoS8Lths3RAjkA · last version 2026-08-22T15:53:38Z. Converted from the artifact to Markdown on 2026-12-15 for agents that cannot open claude.ai artifacts.

aiur-team/aiur · GitHub rate-limit audit

# Where the GitHub budget goes

Every request the daemon, the agents and the Executor make — which pool it draws on, whether a cache stands in front of it, and what it costs. Read it to find spend that buys nothing.

Snapshot 2026-08-22T15:43:51Z · ledger window 14:36:58Z–15:36:57Z, exactly 60.0 min · daemon up 1 h 29 m · no restart inside the window, reconciler warm

## The three identities

Each credential has its own 5,000/hour GraphQL pool and its own 5,000/hour REST core pool. Figures are read from `/rate_limit` on each credential directly, not from `github-cost` — see the note under the table of inefficiencies for why that distinction matters.

### aiur-daemon[bot]

App installation token, minted from a JWT

| Pool | Used |
|---|---|
| GraphQL | 319 / 5,000 (6.4%) |
| REST core | 113 / 5,000 (2.3%) |

4,332 admissions/hr — **96.1%** of everything the broker admits. 898 of them came back free as reconciled 304s: a **20.8%** recovery.

### <agents-gh-account>

PAT `ghp_` · every coding agent

| Pool | Used |
|---|---|
| GraphQL | 567 / 5,000 (11.3%) |
| REST core | 2 / 5,000 (0.04%) |

175 admissions/hr across six live workspaces, and **0 recovered as 304s**. Only 7 GraphQL admissions were recorded against 567 points spent.

### its-everdred

gh keyring · Executor review and merge only

| Pool | Used |
|---|---|
| GraphQL | 20 / 5,000 (0.4%) |
| REST core | 10 / 5,000 (0.2%) |

Not bound in `credential_bindings`, so it never passes through the broker. **Structurally invisible** to the ledger — the number above is the only way to see it.

> ### The single biggest unexplained draw
>
> `<agents-gh-account>` spent **567 GraphQL points** in the measured hour. The broker ledger records **7** GraphQL admissions for that credential. About 560 points/hour — 98.8% of the agents' GraphQL spend — has no local record of who spent it, and at the observed rate that is roughly 1,300 points/hour, some four times the daemon's entire attributed GraphQL draw.
>
> It is not lost traffic. It is mis-filed traffic: `gh pr view` and `gh issue view` are GraphQL on the wire and the guard books them as core.

## The map

Left to right: who is calling, what stands in front of the call, and which pool pays. A red edge is spend that buys nothing repeatable — no validator, no stored body, no reuse next cycle.

```mermaid
flowchart LR

  classDef ident  fill:transparent,stroke:#9aa8a6,stroke-width:1px,color:#6b7a7d;
  classDef waste  fill:#f3d8d4,stroke:#973026,stroke-width:1.5px,color:#3a1512;
  classDef billed fill:#f0e2c4,stroke:#8f6412,stroke-width:1.5px,color:#3a2806;
  classDef free   fill:#d3e8e0,stroke:#1a6e5a,stroke-width:1.5px,color:#0b2c24;
  classDef store  fill:#dfe5e3,stroke:#4d5c5f,stroke-width:1.5px,color:#141a1c;
  classDef sink   fill:#141a1c,stroke:#141a1c,stroke-width:1.5px,color:#f5f8f7;

  subgraph DAEMON["aiur-daemon bot · App installation token"]
    direction TB
    P1["ci_poll_batch · GraphQL<br/>92 pts / 46 calls"]
    P2["comment_poll_batch · GraphQL<br/>77 pts / 14 calls"]
    P3["review_threads_unaddressed · GraphQL<br/>61 pts / 61 calls"]
    P4["build_order_catalog · GraphQL<br/>27 pts / 2 calls · 13.5 per call"]
    R1["GET /pulls · REST<br/>475 calls · 1 free"]
    R2["GET /issues/:n · REST<br/>476 calls"]
    R3["GET /issues + /issues/:n/comments<br/>REST · 307 calls"]
    R5["GET /issues/:n/timeline · REST<br/>24 calls · per dispatch"]
    R6["GET /events firehose · REST<br/>46 calls · 91 free of 150"]
    R7["check-runs + commit status<br/>REST · 32 calls"]
    W1["PATCH issues · POST labels<br/>REST writes"]
    AU["token mint · /rate_limit · preflight<br/>REST"]
  end

  subgraph AGENTS["<agents-gh-account> · PAT · every agent"]
    direction TB
    G1["gh pr / issue view + list<br/>GraphQL on the wire"]
    G2["gh pr checks<br/>GraphQL · never cached, by design"]
    G3["gh api REST GET"]
    G4["gh pr / issue writes"]
    GT["git push · fetch · clone"]
  end

  subgraph EXEC["its-everdred · gh keyring · Executor"]
    direction TB
    E1["review · approve · merge<br/>REST + GraphQL"]
  end

  subgraph INBOUND["Inbound and lifecycle hooks"]
    direction TB
    WH["GitHub webhook · 6 event types<br/>via hooks.aiur.dev"]
    HK[".aiur/hooks before_run<br/>git fetch, every dispatch"]
    HP["hooks.ex preflight<br/>3 REST per hook dispatch"]
  end

  RS[("ResourceStore<br/>ETag / 304 layer")]
  RC[("ReadCache<br/>TTL bodies · 0 hits / 499 misses")]
  SC[("agent gh state cache<br/>60 s TTL · 2.9% hit · no ETag")]

  GQL["GraphQL pool<br/>5,000 pts/hr"]
  CORE["REST core pool<br/>5,000 req/hr"]
  FREE["Costs no quota"]

  P1 -->|no store, no validator| GQL
  P2 -->|no store, no validator| GQL
  P3 -->|no store, unbounded paging| GQL
  P4 --> RC
  RC -->|hit rate 0.0%| GQL

  R1 -->|no ETag, busiest REST site| CORE
  R5 -->|no ETag, no cache| CORE
  R7 -->|cache refuses: verdict state| CORE
  R2 --> RS
  R3 --> RS
  R6 --> RS
  RS -->|304 revalidate| CORE
  RS -.->|free on 304| FREE
  W1 --> CORE
  W1 -.->|retires| RS
  AU --> CORE

  G1 --> SC
  G1 -->|mis-booked to core| CORE
  SC -->|97% miss| GQL
  G2 --> GQL
  G3 --> SC
  SC --> CORE
  G4 --> GQL
  G4 --> CORE
  GT --> FREE

  E1 --> CORE
  E1 --> GQL

  WH -->|Deposit before publish| RS
  WH --> FREE
  HK --> FREE
  HP -->|outside the broker| CORE

  class DAEMON,AGENTS,EXEC,INBOUND ident;
  class P1,P2,P3,R1,R5,G1 waste;
  class P4,R2,R3,R6,R7,W1,AU,G2,G3,G4,E1,HP billed;
  class GT,WH,HK free;
  class RS,RC,SC store;
  class GQL,CORE,FREE sink;
```

Legend:

- Red — Spend that buys nothing next cycle
- Amber — Metered spend, working as intended
- Green — Costs no rate limit
- Grey — Cache or store layer

## What the hour actually cost

### GraphQL, by caller · App pool

| Caller | Pts | Calls | Per call | Share |
|---|---:|---:|---:|---:|
| ci_poll_batch | 92 | 46 | 2.0 | 34.7% |
| comment_poll_batch | 77 | 14 | 5.5 | 29.1% |
| review_threads_unaddressed | 61 | 61 | 1.0 | 23.0% |
| build_order_catalog | 27 | 2 | 13.5 | 10.2% |
| agent-shell:gh | 6 | 6 | 1.0 | 2.3% |
| build_order_pack_status | 2 | 2 | 1.0 | 0.8% |

The top three are the pollers that hold zero `ResourceStore` references — **86.8%** of attributed GraphQL spend. `build_order_catalog` is the single most expensive call in the system at 13.5 points each.

### REST core, by caller

| Caller | Pts | Calls | Share |
|---|---:|---:|---:|
| GET /pulls | 475 | 475 | 39.5% |
| GET /issues/:n | 419 | 476 | 34.9% |
| agent-shell:gh | 94 | 94 | 7.8% |
| GET /issues/:n/comments | 46 | 134 | 3.8% |
| GET /issues | 44 | 173 | 3.7% |
| GET /issues/:n/timeline | 24 | 24 | 2.0% |
| GET /events | 20 | 46 | 1.7% |
| remaining 13 callers | 81 | 86 | 6.6% |

Where calls exceed points, the gap is 304-reconciled traffic: `/issues/:n` recovers 57 of 476, `/issues` 129 of 173. `/pulls` recovers **1 of 1,533** — it sends no validator at all.

## Inefficiencies

Ordered by what they cost. A row is only here if the spend buys something the system already had, could have had free, or cannot see.

| Severity | Inefficiency | Where | Measured cost | Ticket | State |
|---|---|---|---|---|---|
| High | Agents' GraphQL spend cannot be attributed at all | guard + broker + telemetry, three independent gaps | 567 pts spent, 7 admissions recorded — **~560 pts/hr** unaccounted | #2299 | open |
| High | The guard books GraphQL calls against the core ceiling | `github_quota_guard.sh:224-225` leaves `resource=unknown`; `github_budget.py:214-220` buckets on family alone | **3,910 of 4,507** admissions (87%) in the wrong pool | #2297 | open |
| High | Three GraphQL pollers hold zero `ResourceStore` references | `ci_poll_batch.ex`, `comment_poll_batch.ex`, `review_threads.ex` — every verdict field refetched each cycle regardless of what a webhook already deposited | **86.8%** of attributed GraphQL spend | #2265 | in review |
| High | Agents recover no 304s at all | the agent `gh` cache is a 60 s TTL body cache with no validator handling | 175 billable, **0 free** — against 20.8% recovery on the App path | #2299 | open |
| High | 304 reconciliation is partial: lease-less admissions are unreconcilable | `reconcile_response/3` matches on a lease the admission never took | 63% of admissions carried no lease; `pulls` still recovers 1 of 1,533 | #2293 · PR #2296 | rework |
| Medium | Seven daemon read paths consult neither cache layer | led by `fetch_open_pull_request_for_branch/2`, self-documented as the busiest REST site, issued from three call sites per cycle | read cache: **0 hits / 499 misses**, 4,878 `unclassified` refusals per hour | #2298 | open |
| Medium | REST spend is unattributable by construction | `maybe_put_caller/2` is invoked only from `send_graphql/5`, `transport.ex:637` | the majority of request volume bills as `unattributed` | #2298 · #2221 closed, gap remains | open |
| Medium | Webhooks buy a poll-interval widen, not a poll skip | `interval_policy.ex:31-35` — a proven delivery multiplies the interval by 2.0 and nothing else; no per-tick displacement exists | full GraphQL price still paid on every widened tick | #2212 | needs operator |
| Medium | `pull_request_review_thread` is not subscribed | hook 664044094 carries 6 event types; thread resolution still costs a GraphQL round trip. Conversely `check_suite` is handled in the normalizer but not subscribed | every thread resolve pays `:webhook_review_thread` | #2212 | needs operator |
| Medium | Agent cache miss reasons are not written at scale | 3,105 of 3,106 rows are the 5-column form; the reason column exists in exactly one row | 97% miss rate cannot be classified, only guessed at | #2207 | in review |
| Medium | The comment-poll document is the heaviest by shape | 33 targets × `reviewThreads(first:100){comments(last:20)}`, unpaginated | 5.5 pts/call measured — 2.75× the next poller | #2258 | open |
| Medium | Lifecycle hook preflight spends REST outside the broker | `workspace/hooks.ex:233` — 3 REST calls per hook dispatch on daemon App credentials, invisible to the ledger | unmetered; also the hook PATH omits the identity guard, so hook `git` uses ambient credentials | #2298 | open |
| Medium | `github-cost` prints one shared rate-limit window as if it were per-identity | `quota.ex:312-335` keeps one window per resource, last-writer-wins, and never drops it on expiry | reported `core: 950 used` against live credentials at 113 / 2 / 10 — a confident wrong number | #2299 | open |
| Done | Agents held the App private key and could mint installation tokens | `agent_environment.ex` scrubbed no `GITHUB_APP_*` variable, so agent spend was invisible to both the quota meter and the broker | App pool burn **~927 → ~15 pts/min** | #2266 · #2270 | fixed, verified |
| Done | The local budget guard counted free 304s as spend | the guard counted requests admitted; GitHub bills responses that are not 304 | ~3,200 admissions against `core used=224/5000` — a 14× disagreement that stalled the fleet for 20 min | #2278 · PR #2284 | fixed, deployed |
| Done | Retry loop re-ran dispatch authorization per candidate | the amplification that produced the timeline-GET volume, and it ran while paused | ~65× amplification | #2234 | fixed |

## What is not an inefficiency

### Cache refusals that are correct

The read cache refuses `statusCheckRollup`, `mergeable`, `mergeStateStatus`, `reviewDecision`, `reviewThreads`, `latestReviews` and `reviews(` on purpose. A stale merge verdict is worse than a freshly paid-for one. 443 `unsafe_kind` refusals per hour are the cache working. The **4,878 `unclassified`** refusals are not — those are cacheable-shaped reads matching no known caller class.

Same for the agent cache never storing `gh pr checks`: it exits non-zero on failure or pending, so only "all green" could ever replay.

### Traffic that costs no rate limit

- **All git traffic.** `push`, `fetch`, `clone` and `ls-remote` go over git smart-HTTP, which is not the REST API. This is the largest un-metered GitHub traffic in the system and it is free.
- **Inbound webhooks.** Delivered over the Cloudflare tunnel, HMAC-verified, answered 202 immediately, and deposited into `ResourceStore` *before* publish — so a consumer woken by the event finds the body already there.
- **The `.claude` PreToolUse validator** short-circuits before resolving a real `gh` and touches no network.

---

Sources: `/rate_limit` read directly on all three credentials · `~/.aiur/github-budget/budget.sqlite3` admissions ledger · `aiurdev github-cost` per-caller attribution · 60 workspace `agent-cache.tsv` files · `gh api /repos/aiur-team/aiur/hooks` · a full read of `src/lib/aiur/github/`, `src/priv/github_quota_guard.sh`, `src/priv/github_budget.py`, `.aiur/hooks` and `src/lib/aiur/workspace/hooks.ex`.
Provider and model token budgets are a separate resource and draw on no GitHub pool.
