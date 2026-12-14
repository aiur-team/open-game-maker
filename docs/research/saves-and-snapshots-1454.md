# Platform saves and named snapshots (#1454)

Research spike, 2026-12-10, on core main `b46a86b9c`. Kevin's direction (2026-11-26): platform cloud saves for play,
plus named snapshots for review, QA and debugging. His 2026-11-29 split: the snapshot half is un-deferred, cross-device
sync stays deferred.

## What exists

**Cross-device saves are already built.** Saves are stored server-side per user and game, not in the browser:

- `packages/db/src/schema/saves.ts`: `save_slots` (slot `auto` plus manual `1`–`3`, optional label) and
  `save_revisions` (every write kept with build id, branch, release, save schema version, payload, sha256, device id,
  client sequence and reason: pause, checkpoint, interval, hidden, manual, migration, update).
- `services/api/src/saves/`: list, read and write routes under `/api/v1/games/:gameId/saves`, with schema checks
  against the running build (`ok`, `needs_migration`, `unsupported_old`, `incompatible_after_rollback`) and older
  compatible revisions.
- `services/api/src/saves/lease.ts`: a play lease (30 s TTL, heartbeat, takeover) so one device plays at a time.
- `apps/web/src/routes/game/startup-save.ts`: the app restores the `auto` slot at startup on whatever device the player
  signs in on.
- Games: Dusk Helm (`saves: true`), Goblin Cellar and Blobs implement `serialize()`.

So the deferred "sync" half is mostly done. What it lacks is play across devices at the same moment, which the lease
rules out on purpose, and saves for external games (#1386, parked).

**Scenarios are code-defined starting states.** `GameModule.scenarios` maps a name to a save; `?scenario=<name>[&seed=]`
starts it (`packages/sdk/src/core/scenarios.ts`). A scenario run boots with `saves: false` and drops writes
(`packages/sdk/src/core/boot.ts`), so a slice never touches the player's save. The SDK sets `window.__gmScenario` to the
started scenario's name, or `null`.

**Builds are kept forever.** `?build=<id>` opens any stored build (`GameScreen.tsx`). Decision D-ARTIFACTS keeps every
build; `collectBuildArtifact` exists but nothing calls it on a schedule. Measured today: 784 build folders, 37 GB, with
503 GB free on the disk. `ops/bin/ogm-retention` never selects builds.

**The review Play gate** (`gm qa review-play`, WebKit at iPhone size, #1974) checks first frame, crashes and memory for
60 s. It does not check that the linked scenario started.

**Bug reports** capture game, build, errors, logs and screenshots (#1334), but not the game state.

## Kevin's three snapshot items

| Item | State today | Ticket |
| --- | --- | --- |
| 1. Retention: never collect a build an open card or QA record uses; collect by disk budget, not count | Holds trivially: nothing collects. No disk pressure. | #2331 (parked until a collector is built or space runs low) |
| 2. Validation: a card's build + scenario link must boot into that scenario | Gap: the gate passes a link that lands on the title | #2329 |
| 3. Captured-state snapshots (building on open-games #1085) | Gap: only code-defined scenarios; no "keep this moment" | #2330 |

## Proposal

1. **Scenario check in the Play gate (#2329).** Read `__gmScenario` after the first frame and fail when it differs from
   the link's `scenario`. Builds that declare no scenarios report "unchecked" instead of failing. Small; it removes the
   by-hand link check.
2. **Named snapshots (#2330).** A host action asks the running game to serialize and stores the payload as a named
   snapshot in its own table (game, build, save schema, name, author, time, thumbnail), never in a player slot.
   `?build=<id>&snapshot=<id>` opens it with the scenario isolation (no restore from, no writes to, the player's saves).
   The bug-report sheet attaches one, so a report reopens at the moment it describes. This is also the core half of
   open-games #1085.
3. **Build retention (#2331).** When a collector is built: protect builds that releases, open cards, QA records and
   snapshots reference; collect oldest first within a disk budget.

Cross-device sync needs no new ticket while it stays deferred. If Kevin later wants it, the open questions are
conflict handling for two devices offline at once (the lease forbids it today) and saves for external games (#1386).
