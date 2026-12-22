# @ogm/contracts

Shared runtime contracts for Open Game Maker. C3 asset cards and map
layouts remain JSON-Schema-first; newer families are authored in Zod and emit
committed JSON Schema.

Each new family owns one `src/<family>.ts` file and exports a `<family>Schemas`
record (`health.ts` keeps its original `schemas`). The build makes the family
available as `@ogm/contracts/<family>`, for example `@ogm/contracts/room`.
Use family imports in new code. For browser runtime imports, choose a
browser-compatible family or use `@ogm/contracts/browser`. The `card` and
`validate` families use Node APIs.

Existing root imports remain supported by the append-only `src/index.ts` barrel.
Keep new private helpers under `src/internal/`.

A `<family>.vN` stem pairs with
`fixtures/<family>.vN.json`; a `<family>.<shape>.vN` stem pairs with
`fixtures/<family>/<shape>.json`, or with every file in `fixtures/<family>/<shape>/`.
Negative fixtures live in `fixtures/<family>-negative/`.

```sh
pnpm --filter @ogm/contracts build
pnpm --filter @ogm/contracts generate
pnpm --filter @ogm/contracts emit
pnpm --filter @ogm/contracts check
pnpm --filter @ogm/contracts test
```

`check` rejects stale generated types, stale emitted schemas, and fixtures that
do not validate against their matching schema.

## Compatibility with live builds

Game-facing contracts (the game manifest and the bridge) are additive. Each game
builds against its own pinned core, but the host validates every build with the
latest schemas, so a removed or narrowed field breaks every live build that still
uses it. `fixtures/live-builds/` holds the `dist/manifest.json` of each game's
live build and one bridge handshake per pinned `SDK_PROTOCOL`;
`test/live-builds.test.ts` fails when the host rejects any of them. To retire a
field, keep accepting the old form (an explicit `.or()` or a default) until no live or
pinned build uses it. A fixture changes only when its game's pin moves. Leave the
manifest's `credits` out of it: they name people, and this repository is public.
