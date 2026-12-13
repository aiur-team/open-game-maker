# @ogm/contracts

Shared runtime contracts for Open Game Maker. C3 asset cards and map
layouts remain JSON-Schema-first; newer families are authored in Zod and emit
committed JSON Schema.

Each new family owns one `src/<family>.ts` file, exports a `<family>Schemas`
record (`health.ts` keeps its original `schemas`), and adds one line to the
append-only `src/index.ts` barrel. A `<family>.vN` stem pairs with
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

## Browser entry points

Use `@ogm/contracts/browser/<domain>` in browser code. The domains are `assets`,
`creation`, `editor`, `game`, `multiplayer`, and `platform`. Add new browser-safe
exports to the corresponding module under `src/browser/`. The compatibility
entry point `@ogm/contracts/browser` re-exports all six domains.

## Compatibility with live builds

Game-facing contracts (the game manifest and the bridge) are additive. Each game
builds against its own pinned core, but the host validates every build with the
latest schemas, so a removed or narrowed field breaks every live build that still
uses it. `fixtures/live-builds/` holds the `dist/manifest.json` of each game's
live build and one bridge handshake per pinned `SDK_PROTOCOL`;
`test/live-builds.test.ts` fails when the host rejects any of them. To retire a
field, keep accepting the old form (an explicit `.or()` or a default) until no live or
pinned build uses it. A fixture changes only when its game's pin moves.
