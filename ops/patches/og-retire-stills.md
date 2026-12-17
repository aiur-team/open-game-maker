# Worker stills cutover

Install on the Executor host after the core PR merges. Use the
[capture slice installer](../../docs/ops/runbook.md#install-a-worker-capture-slice) for the live worker parent.
The NUC Codex launcher uses `ogm-games.slice`. Its `--capture` option starts a visual ticket under
`ogm-games-capture.slice` and records that placement for later launches. The load wrapper keeps a capture in
its child slice after admission, including when it can reach the user systemd bus.

## Stage the changes

Set `checkout` to the updated core checkout, `executor` to the live Executor directory, `core_worker_repo`
and `games_worker_repo` to the repositories used to assemble prompts, and `load_wrapper` to the live
`heavy-run.sh`. Wait until the current game merge batch has drained. Run the following in a shell on the Executor.

```sh
set -eu
stage=$(mktemp -d)
cp -p "$executor/codex-launch.sh" "$stage/"
cp -p "$load_wrapper" "$stage/heavy-run.sh"
# The old top-level review path is host-specific and only used by the removed capture loop.
sed '/^REVIEW_ROOT=/d' "$executor/host-steps.sh" > "$stage/host-steps.sh"
cp -p "$core_worker_repo/scripts/meta/host-pipeline-health.sh" "$stage/"
cp -p "$core_worker_repo/.aiur/prompt.md" "$stage/core-prompt.md"
sed -E '/^ *(- )?Host stills are off: capture from prod yourself after your PR publishes;/d' \
  "$games_worker_repo/.aiur/prompt.md" > "$stage/games-prompt.md"
cp -p "$core_worker_repo/CLAUDE.md" "$stage/executor-claude.md"
cp -p "$core_worker_repo/.claude/skills/gm/SKILL.md" "$stage/executor-gm-skill.md"
cp -p "$(dirname "$load_wrapper")/lane-brief-common.md" "$stage/"
for change in og-worker-capture og-worker-stills-prompts og-retire-stills; do
  patch --dry-run --batch --fuzz=0 -d "$stage" -p0 -i "$checkout/ops/patches/$change.patch"
  patch --batch --fuzz=0 -d "$stage" -p0 -i "$checkout/ops/patches/$change.patch"
done
for script in "$stage"/*.sh; do
  bash -n "$script"
  shellcheck -S error "$script"
done
```

If a patch fails, reconcile it against the current file before installation. Back up each live file, then install
each staged file with its original mode using a temporary file beside the live path and `mv` into place. Restart
`ogm-host-steps.service` and confirm it is active. Use `codex-launch.sh --dry-run --no-prepare --capture <og|core> <ticket>`
on a prepared workspace to check the planned service. Add a resume note that points to the new capture instructions
when resuming a thread that started before the prompt update.

Search the active scripts, unit configuration, and operator instructions for `HS_STILLS`, `HS_VISUAL_GATE`,
`shell-local`, `SHELL_PORT`, `shell-games.tsv`, and `shell-games-refresh.sh`. The live merge pipeline should
select affected games via `og-affected-games.ts`; verify `og-publish-all.sh` has no active caller. Move the
legacy `shell-local/`, `shell-games.tsv`, `shell-games-refresh.sh`, and unused `og-publish-all.sh` out of the
Executor directory into the rollback backup. Confirm the runner is absent there and
`ls "$checkout/ops/executor/shell-local"` fails on the running stack checkout. The signed-in production play check
continues through `ops/bin/ogm-qa-game-play --game <slug>`.

## Verify three rounds

Use three consecutive real visual worker rounds, including Blobs and Dusk Helm. Launch each with `--capture`.
In the worker, use the host load wrapper to run `pnpm gm look shell --dist <game-dist> --out <round-stills>`.
Use the Blobs manifest's default tap sequence, and use explicit `--tap` and a separate output directory when the
round needs another mode. Open the requested viewport stills and attach them to each round.

While each capture runs, check `/proc/<worker-pid>/cgroup` and `/proc/<chromium-pid>/cgroup`. Confirm both are
beneath the capture child and its `cpu.max` quota divided by period is 3. Record the effective `memory.max` and
`pids.max` across the hierarchy. If the host moves processes between cgroups, repeat the checks after a move.
Start sampling the one-minute load in a host terminal before the first round:

```sh
while sleep 5; do
  printf '%s %s\n' "$(date -u +%FT%TZ)" "$(cut -d' ' -f1 /proc/loadavg)"
done | tee "$stage/load.tsv"
```

Stop sampling after the third round. Inspect the host-steps log for that window and verify it has no host-stills
run. Verify the peak from `awk 'NR == 1 || $2 > peak { peak = $2 } END { print peak }' "$stage/load.tsv"` stays
below 80. Record the peak and the three round links on [#1598](https://github.com/its-everdred/open-game-maker/issues/1598).
