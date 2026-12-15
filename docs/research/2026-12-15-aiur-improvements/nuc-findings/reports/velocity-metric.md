You are a Codex agent for the OGM Executor on the NUC. Build ONE small, code-only velocity metric. Kevin (2026-12-15): "measure as you make changes and make sure that we're continuously increasing our velocity over time." He also stopped an earlier self-improvement loop because it added too much complexity, so keep this minimal: one script, one timer, no dependencies beyond python3 stdlib and `gh`.

## Build
1. `~/.local/state/ogm/velocity/velocity.py` (python3 stdlib only; shells out to `gh` with at most ~15 calls per run, ≥1 s apart; GitHub's secondary rate limit tripped at 06:22Z today). Each run appends ONE JSON line to `~/.local/state/ogm/velocity/velocity.jsonl` with:
   - ts (UTC ISO)
   - core and games: open_prs, open_nondraft, open_conflicting, merged_last_1h, merged_last_24h
   - core: median and p90 hours from PR ready_for_review (or created, if never draft) to merged, over PRs merged in the last 24 h
   - core main: latest `ci` workflow run on main (sha, conclusion), plus main_green_pct_24h = share of the last 24 h when main's newest completed `ci` run was success (walk `gh run list --branch main --workflow ci` completions)
   - core: median `ci` wall minutes (created→updated) of successful PR runs completed in the last 24 h
   - board: done / total and per-status counts from `~/.local/state/ogm/scratch/queue-board/cards.json` (reuse the logic in `~/.local/state/ogm/scratch/queue-board/ascii-bar.py`; read it, don't modify it)
   - `--print` flag: a 4-line human summary comparing now vs the first line in the file (baseline) and vs 24 h ago: merged/24h, median merge latency, main green %, open non-draft PRs, board done.
2. A systemd user timer `ogm-velocity.timer` (hourly at :50) + `ogm-velocity.service` (Type=oneshot, CPUWeight=20) running it. Write the unit files to ~/.config/systemd/user/, then `systemctl --user daemon-reload && systemctl --user enable --now ogm-velocity.timer`.
3. Run it once now to record the baseline; run `--print` and include the output at the end of yours.

## Rules
Read-only on GitHub (no comments, labels, merges). Don't touch any repo checkout. No Netlify URLs. If a field can't be computed reliably, write null and say why in your final output rather than guessing.
