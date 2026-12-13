# QuickJS-ng

- Source [QuickJS-ng](https://github.com/quickjs-ng/quickjs)
- Tag `v0.18.0`
- Commit `d7215b0ad3fc2c562e8317fd9bca058fd4863804`
- Fetched 2026-12-12
- Local patch adds an opt-in structured-clone mode to binary object IO for
  `src/core/clone.c`. The mode copies enumerable string-keyed properties,
  preserves sparse arrays and graph identity, snapshots collections before
  getters run, and rejects unsupported values with `DataCloneError`. Default
  binary object serialization is unchanged.
- Local patch: `JS_GetTypedArrayBuffer` reports the current byte length of views that track a resizable buffer.
- Local patch routes regexp compilation and replacement allocation failures
  through the engine's standard out-of-memory error.

This directory contains the files required to build the runtime engine. When upgrading the engine, re-record the fixture work-unit counts and re-baseline `perf/budgets.json` in the same PR.
