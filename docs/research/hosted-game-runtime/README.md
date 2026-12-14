# Hosted game runtime planning pack

Feature: `hosted-game-runtime`; logical prefix: `R`; plan version: 1. This is an unpromoted planning collection for #1849 on the ticket branch, not a live build order. The Executor owns promotion and queue placement. Commit and push of this ticket's PR are authorized; creating tracker issues, assigning collection membership and merging are not implied by this planning work. No planning SHA is approved yet; approval must pin the final merged planning commit before promotion. Tracker state and placement are unknown until independently read back.

[Research](../2026-12-02-core-runtime-from-host.md) · [Requirements](requirements.md) · [Decisions](decisions.md) · [Typed graph](graph.json) · [Wave analysis and validation](validation.md) · [Questions and handoff](questions-or-commands.md) · [Ticket contracts](tickets/)

Source precedence: explicit operator decisions; existing accepted contracts and approved requirements; GitHub for promoted ticket state; Aiur for live runtime state; this pack for proposed intent. Evidence was inspected at core `9f1f5135f312dc849c012802e5f30f5f93ce7aef` and open-games `6f678b943c75823c012afdb1407edffbe76aac82`. Open PR snapshot: a title-filtered query for core/runtime/bump/publish returned #1843, a 3D export and runtime LOD gate; this is not a complete overlap scan. Re-query issue and PR state at execution.

Finite boundary: retain existing published builds, move eligible browser runtime code to a host-served compatible release, migrate the named games or document why none exists, prove a runtime-only update without rebuilding, and retain rollback and release gating. Build-time tools and game content remain independently versioned. R11 owns end-to-end acceptance. Execution ends when its evidence passes and all release-required dependencies are complete; do not expand scope indefinitely.

Deferred findings ledger: empty at planning time. Execution routes acceptance blockers into bounded work, review findings back to their owner, and optional ideas to this ledger for later triage. Proposed placement: after existing prerequisites and operator-selected queue priority; no placement is claimed.
