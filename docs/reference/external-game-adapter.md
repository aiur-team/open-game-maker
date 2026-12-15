# External game adapter (`@gm/sdk/external`)

`bootExternalGame` connects an existing browser game's lifecycle and input to the OGM SDK. It exports the
`ExternalGameAdapter`, `ExternalGameContext`, `ExternalGameOptions`, `ExternalInput`, and `ExternalGamepadBinding`
types. An external game keeps its source and build in its own repository.

The adapter publishes an empty editor surface. Games that declare scoped storage can restore their selected OGM save
before startup. The optional simulation-state probe supports pause conformance checks in test builds. Snapshot links, replay restoration,
multiplayer, and named scenarios remain unsupported.

The game integration and verification instructions live in the
[external adapter guide](../../skills/gm-input/references/external-game-adapter.md), routed through `gm-core` and
`gm-input`.
