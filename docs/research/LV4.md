# LV4: external shim boot

Reviewed against `origin/main` at `3faa1fed0272a9793e5128ac9b2c69c1ec6497a3` for #3105.
The existing jsloop wrapper already uses `bootExternalGame`, while the standalone template starts a separate headless
SDK module and constructs its own shim host. The Emscripten wrapper from #2767 is absent from main; reviving it is
#3104, which the build order places before LV4.

`ExternalSession` already holds startup until the host releases its restore, delivers input on the SDK clock, owns the
scoped save bundle and suppresses capture until an adapter permits it. A shared shim adapter can reuse that session for
bindings, release, pause, disposal, progress and the first rendered frame. It must retain jsloop's player-zero action
snapshots and also allow the per-player action changes used by Emscripten. Checkpoint-gated adapters must refuse capture
until the engine actually reports a checkpoint.
The template validates its restored engine bytes before any scoped storage is changed or a restore is acknowledged.

The standalone template uses the shared adapter and keeps its engine steps on the SDK clock. Its new generated games
store the fixture's three state bytes in scoped external storage. Existing game repositories keep their original source
and save format; copying the new boot path into an existing game requires an explicit save migration.
Scoped saves are not exposed through draft state probes, so the QA round-trip check reports unavailable state instead
of treating two null values as evidence that a save survived.

This slice does not incorporate #3104's unmerged Emscripten files. Once #3104 lands, switch its external wrapper to the
shared adapter, preserve runtime-error reporting and per-player input, and rerun its browser conformance suite before
closing #3105.
