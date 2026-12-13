# Handheld performance budgets

From `packages/handheld-runtime`, run `cmake --workflow --preset x86`,
`pnpm test:perf`, then `node scripts/perf-gate.mjs`. Each game row names a
bundle, an optional replay, and a run length in whole blocks of 60 ticks. Budget
paths are relative to the runtime package. The gate converts text replays with
the runtime's replay encoder.

- **QuickJS work units** measure script work at boot and in each complete
  60-tick block. The gate checks boot and the highest block separately.
- **Callgrind Ir** counts instructions from the full runtime, including native
  rendering and audio. The gate runs the same bundle and inputs on the head
  and base release binaries under `setarch -R`. CI allows at most 5% growth.
  Use `--base-bin <path>` locally to enable the comparison, and `--runs 3` to
  compare medians and verify repeatable work counts. CI reports when the base
  predates the runtime.
- **Estimated device frame time** uses HX-14's measured `msPerWorkUnit` and
  `msPerMIr`. The QuickJS term uses the highest block's work per tick, and the
  Ir term uses mean head instructions per tick. Fill both fields,
  `calibratedAt` and `calibratedBy` after the device run. With calibration,
  the estimate is checked against `frameBudgetMs`.

For an intentional budget change, run `node scripts/perf-gate.mjs --update
--runs 3` locally with the release build. The update records the measurements,
sets the tick cap to 125% rounded up, then uses the same rule plus two units
for boot. Review the resulting diff and explain each increase in the PR. A
QuickJS bump requires a full re-baseline. CI rejects `--update`.

The active budgets use the dot-chase replay and the 1× script fixture. HX-09
supplies the native drawing benchmark and HX-58 supplies the three Blobs replays.
