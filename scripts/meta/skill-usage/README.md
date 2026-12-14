# Skill experiment collection

This work in progress collects evidence locally under `assets-local/experiments/skills/`.
Do not commit that directory: rollout and artifact records can contain local paths.

- `inventory.py` discovers skill instructions and updates `docs/meta/skills/inventory.json` and its Markdown view. A SHA-256 identifies the instruction contents. Unknown provenance, licence and original installation date are left unknown. `first_seen` is the discovery date, not a claim about when a skill was installed.
- `scan.py` reads Codex and Claude rollouts; `scan2.py` reads Aiur event logs. They keep byte offsets and turn aggregates in `state.sqlite3`, then replace `ledger.jsonl` with a deterministic export. Their defaults include files modified since 2026-11-08. `ogm-codex/w/<ticket>` workspaces are attributed only when the session metadata records a supported repository origin. Previously checkpointed unattributed sessions with that provenance are replayed once; sessions without it remain unknown.
- `metadata.py` retrieves GitHub label-change history for tickets in the ledger and reconstructs labels at each turn, recording the observation time. Re-run it when new turns appear; unavailable issue history stays unknown.
- `artifacts.py --repo <repo> --ticket <number> --commit <sha> --post-id <comment-id> [--turn-id <turn-id>] --skill <skill> [--target <file>] [--score <json>] <file>...` records explicitly attributed visual files. Each file is copied by hash, so overwriting a render does not change an earlier iteration. Use `--skill` once per skill.
- `scan-posts.py` incrementally checks issue comments for review files and imports recoverable media; only explicit ready posts count as iterations, while other references remain unclassified. Unresolved files keep their cursor pending.
- `backfill-posts.py --repo <repo> --ticket <number> <comments.json>` imports candidate paths from an issue-comment JSON export. It marks attribution as historical inference and refuses files modified after the comment; missing or changed files are reported.
- `experiment-report.py` writes a self-contained `report.html`, embedding available images and videos. Missing values remain unknown, and attribution alone does not prove that a skill caused an outcome.
- `collect.sh` runs both scanners and refreshes the report, serializing invocations with a local lock. After merge, the Executor adds it to the host auto-update loop hourly; it reports failures and missing overlap configuration.
- `coverage-audit.py` runs after label enrichment in that collector and writes `coverage-audit.json`. It flags UI/visual turns with required skills absent from the mapped prompt, distinguishing unobserved skills from attempted reads or actions that may have failed; recent findings are also printed. It reads game role requirements from `skills/gm-core/references/roles.md`. The live core mapping can be supplied as `assets-local/experiments/skills/coverage-policy.json`, for example `{"open-game-maker":{"role:ui":["gm-glass"],"role:visual":["gm-verify"]}}`; list the actual mandatory skills for each role. Without a policy, those turns are listed as `no_policy`. Earlier turns remain in the report so late evidence can be checked; missing labels or times are reported separately. Unobserved does not prove unused, and current requirements can differ from older mappings. Source coverage is unknown: the ledger cannot identify unlabelled UI work or PC sessions without recorded repository provenance. A failed scanner or enrichment marks `collection_status` incomplete; an unsuccessful audit leaves an incomplete marker. The collector does not start or re-enable an hourly schedule.
- The same hourly collector runs [`overlap-collect.ts`](../overlap-report.md) when the local overlap configuration is present; otherwise it warns that those metrics are unavailable. Overlap reports keep unverified coverage unknown.

Complete malformed records are recorded as errors with their file and byte offset; collectors return failure until the data gap is resolved. Incomplete trailing lines are retried on the next run. If a file is replaced or truncated, collection refuses to replay it on top of existing aggregates: rebuild the local ledger into a fresh state directory after preserving any artifact records. Do not delete the original logs. Cursor commits and aggregates are transactional, but the JSONL exports are derived files and can be regenerated.

The current implementation does not yet provide complete acting-skill attribution, all requested labels and timing metrics, or an automated comparison of newly introduced skills. It is not evidence of a complete historical backfill.

Run the focused checks with:

```sh
python3 -m unittest discover -s scripts/meta/skill-usage -p 'test_*.py'
```

To repair historical mapped skills and look-score counts, run `flock assets-local/experiments/skills/collect.lock python3 scripts/meta/skill-usage/backfill-turn-fields.py`. Interrupted replays resume from a temporary database in the state directory; if the parser changes, remove `backfill-replay.sqlite3` and restart. Use `--allow-missing` only when sources are unavailable or records are malformed: recovered fields are lower bounds, marked by `turn_fields_complete: false` (and ≥ in the report).

Calls recorded by multiple sources for a turn use the largest per-source count, avoiding double-counting mirrored commands; the report marks counts with ≥ because distinct calls may be split across sources or occur in shell syntax the scanner cannot prove executed.
