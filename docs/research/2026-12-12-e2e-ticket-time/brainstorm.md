# End-to-end ticket time: where it goes (2026-12-12)

Kevin, 2026-12-12: "prioritize those fixes and brainstorm any other tickets that will speed up e2e ticket time asap!"

The path a ticket takes: filed → worker launched → PR → CI green → merged → deployed or published → card in front of Kevin → his pick relayed back.

Everything below was measured on the NUC on 2026-12-12 between 21:45Z and 22:10Z. Sources: the GitHub API, the `aiur-replies.md` HS_ATTENTION inbox, PC lane state (`scratch/pc/*`), `~/ogm-ci` on the PC, the `ogm-api` journal, and the game-health evidence folders.

## Headline numbers

| Stage | Measured |
|---|---|
| Worker run (PC lane, 141 implementation runs) | median 12.5 min, p90 47 min |
| PR open → merged (60 core PRs merged today) | median 5.3 h, p90 9.3 h, max 11 h |
| Hosted Actions `ci`, created → done | median 211 min; 125 runs queued, oldest 220 min |
| Merged → card in front of Kevin | 26 rounds raised UNCARDED-REVIEW; 7 sat >12 h, worst 39 h |
| Verdict → next round | not measurable: `review-loop-metric.py` crashes or reports 0 |

Workers are fast. Nearly all of the elapsed time is spent waiting: for CI, on merge conflicts, on stacked bases, on the load gate, and for cards.

## Ranked delays

1. **Hosted CI queue.** Measured: PRs wait a median of 5.3 h from open to merge, and `ci` takes 211 min from creation to finish. Of the 125 runs queued at 21:50Z, 13 were main pushes that are never cancelled. Cause: one hosted run per PR head and per main push, with no cancellation and no batching. Tickets: #2818 (cancel superseded runs) and #2874 (core batch merge), both already in flight. Added measurements to #2874, which also notes that the PC `pc-batch.sh` result should become the merge signal. Estimated saving: 3–4 h per PR.
2. **NUC load gate held by QA browsers.** Measured: 986 game-health browser runs today (about 45 an hour, about 2.3 min each). Single builds were rechecked up to 97 times, and one failing pair reran 38 times on the same build. Headless browsers were the largest CPU user (about 380 % of 12 cores), load sat at 97–118, and the fill gate (`load < 80`) held launches with slots free. Ticket: **#2879**, which checks each build once, never reruns a failure on an unchanged build, and opens one repair ticket (linked from #1658). Estimated saving: launches no longer held for hours; the NUC gets roughly 1.5–3 cores back.
3. **Rounds with no card.** Measured: 26 tickets waited on Kevin with no card, worst 39 h. There were 15 `lack a ## Prototype review section` misses and 4 prototype-review posts lost on HTTP 0 while the API restarted. Cause: cards are built by a Claude session script and the relay agent, the alert repeats with no action, and failed posts are not retried. Ticket: **#2880**, a host service that cards every round within 10 min, with a fallback card and retried posts. Estimated saving: up to 12–39 h for each round affected.
4. **Stacked PRs get no CI and never retarget.** Measured: 31 of 136 open PRs sit on non-main bases, and the PC queue logged 445 `no stacking` skips across 58 tickets. Cause: `ci.yml` runs only for PRs against main, and `delete_branch_on_merge` is false on both repos, so GitHub never retargets the stack. Ticket: **#2881**. Estimated saving: unblocks the handheld and portable chain (about 30 PRs) without hand rebases.
5. **Merge conflicts between parallel UI PRs.** Measured: 29 of 136 open PRs are CONFLICTING. There were 5 MERGEFIX rounds plus 8 conflict notes today, each costing an extra worker run and a fresh CI wait. Cause: dispatch ignores file overlap (catalogue.tsx, contracts index, about 12 editor files). Ticket: **aiur ask** `scratch/aiur-asks/overlap-aware-dispatch.md`. Estimated saving: one worker round plus one CI wait (about 4 h) per conflicting PR.
6. **API restart storms.** Measured: `ogm-api` restarted 10 times today, once per core merge. Each restart reloads the card index for minutes at 220 % CPU, which causes 502/504 errors in health checks and lost review posts. Ticket: #2867/#2872, already in flight; added the restart evidence and a done criterion of ready within 10 s after a restart.
7. **Hand-run dispatch across three hosts.** Measured: aiur dispatch is paused, so launches go through session-scratch scripts. `cloud-owned.txt` (100 entries) and an ssh pgrep stand in for claims, and duplicate `-cloud` branches were fixed by hand several times. `rework` starts nothing (36 queue notes today). Ticket: **aiur ask** `scratch/aiur-asks/single-claim-multi-host.md`. Estimated saving: no duplicate runs, and reworks start within minutes rather than at the next Executor turn.
8. **The release gate fails after merge.** Measured: RestoreBound failed to publish 11 times over 5 h on a token-like string in a merged docs file. Goblin Cellar and Blobs were blocked by review media and unregistered PNGs. Cause: og-batch pre-checks only review media, so the rest of the gate runs only at publish. Ticket: **#2882**, a check-only `gm publish` mode in og-batch and og-merge. Estimated saving: about 5 h of game downtime each time it happens.

## Also filed

- **#2883**: a tailnet-only NUC preview of the web app at each main merge. Netlify is on hold, so merged UI never reaches Kevin. No Netlify credit is spent, and the production deploy policy is unchanged.
- **#2884**: `review-loop-metric.py` crashes on envelope pick files, reads only `dec_*` keys and reads a stale picks folder, so the core loop metric shows 0. The fix adds PR → merge and merge → publish medians, so the fixes above can be measured.

## Considered, not filed

- A self-hosted Actions runner on the PC. The repo is public, so fork PRs could run code on Kevin's PC. Making the PC batch result the merge signal (#2874) gets the same throughput without that risk.
- Raising the load gate threshold. That treats the symptom. #2879 removes the load instead.
- The PC CI baseline of 11 failures, all in `test/builds/hook.test.ts`. These failures are specific to the PC environment and hide real regressions in that file. It is worth a small ticket once #2874 makes PC CI the merge signal.

## PC queue order (front)

#2879, #2880, #2881, #2883, #2882, #2884.
