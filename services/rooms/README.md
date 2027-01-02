# `@ogm/rooms`

The rooms service is a relay-only Colyseus process. A seat's browser remains authoritative for its own simulation; the service keeps membership, the room pin, phase, presence, `lastRev`, and — for a protocol-2 room — the seat table and one epoch.

The OGM-002 systemd unit starts it with:

```ini
ExecStart=node services/rooms/dist/main.js
```

Set `OGM_ROOMS_SEAT_RECONNECT_SEC` in the rooms environment to change how long a running match waits for a missing player; it defaults to 60 seconds and accepts 1–3600 seconds. A lobby waits 30 seconds at most.

It reads `OGM_ROOMS_PORT`, `OGM_WS_TOKEN_SECRET`, `OGM_ROOMS_INTERNAL_SECRET`, `OGM_API_INTERNAL_URL`, and `OGM_GAMES_ORIGIN` through `@ogm/config`. The process binds `127.0.0.1` unless `OGM_LISTEN_HOST` says otherwise; real values belong in `~/.config/ogm/env/rooms.env` with mode `0600`.

On Railway (#3320) it runs from `services/rooms/Dockerfile`, on the service that `ops/bin/ogm-railway-setup` creates with the variables that `ops/bin/ogm-railway-env` sets. The image listens on `PORT` (8080) and `::`, so the prod API reaches `/internal/*` over private networking at `http://rooms.railway.internal:8080`, and rooms calls the API at `http://api.railway.internal:4300`. The WebSocket transport pings every client every 3 seconds, well under Railway's idle limit. `ops/railway/compose-test.sh` builds both images and checks a QA room grant end to end.

The pinned multiplayer packages are `colyseus@0.18.10`, `@colyseus/core@0.18.24`, `@colyseus/ws-transport@0.18.4`, `@colyseus/schema@5.0.43`, `@colyseus/testing@0.18.6`, and `@colyseus/sdk@0.18.9`.

For local development:

```sh
pnpm --filter @ogm/rooms dev
```

## Protocols

One process serves both protocols; each room runs exactly one, stored in `state.protocol` and compared on join.

| | protocol 1 | protocol 2 |
| --- | --- | --- |
| Seats | `members[].playerIndex`, owner 0, players 1… | a fixed seat table `seats[0..maxPlayers-1]`; `members` is rebuilt from it |
| Authority | the owner's browser | each seat's own browser (`net.start.mode`, opaque to the room) |
| Match state | `phase`, `playRev` | plus `epoch`, `startAt`, `pausedAt`, `seed`, `primarySeat` |
| Reconnect | `allowReconnection(120 s owner / 60 s player)` | a per-seat window owned by the room: 60 s in a match, 30 s in a lobby |
| Creator leaves | the room ends (`host-left`, `owner-closed`) | the seat is given up like any other |
| Editing | `design.tx`, `presence`, `draft.*`, `kick`, `phase` | identical, unchanged |

A room's protocol is chosen at create (`POST /internal/rooms`, `POST /api/v1/games/:gameId/rooms`) and never changes. A join whose `protocol` differs is rejected with `PROTOCOL_MISMATCH`; reload to join.

In protocol 2, a seated player may pause a playing match. The pauser may resume it; when exactly two non-forfeited seats are occupied, either player may resume. The room refuses a resume while an occupied seat is disconnected and announces a three-second countdown before continuing. The existing configurable seat rejoin window applies while paused; once the pauser has forfeited, any seated player may resume, and the room starts the countdown itself once no seat is awaiting reconnection. Spectators cannot pause or resume.

For per-seat authority, the room first probes every seat for its simulation tick, then announces a future boundary tick and waits for every connected player to acknowledge it before starting the countdown. A client that has already passed it cannot safely rewind: it is disconnected and gives its seat up at once, because it could not come back into this match. So does a client that has not acknowledged the boundary within 30 seconds. When its player has left the page, it has the match's whole rejoin window instead, because a hidden page draws no frame and its game stands still. A client that loses its connection before it acknowledged may join again inside its window and acknowledge then. A player who joins during a prepared pause starts short of the boundary and runs up to it, so a reload neither restarts the epoch nor counts as late. An SDK that knows the boundary protocol sends `net.pause.position` when a match starts. A seat that never did and does not answer the probe within two seconds runs an SDK built before the protocol: the match then pauses at the room's current tick for every seat (`net.pause`) and resumes with `net.resume`, as those builds expect. A seat that did announce it is only slow (a busy CPU can hold its answer for seconds), so the room waits 30 seconds for its answer before falling back.

A player may have several pages on his seat, for example because he opened the invitation twice (#3988). Only the one he looks at counts. A page that said `away` in its `match.pause.request` neither starts a pause nor is waited for while another page of the same account is in use. A page is in use from its join on, and again after `match.resume.request` or `net.ready`. Once he has left all his pages, or closed the one he used, he is away like a player with one page. A player who is late loses all his pages at once.

When he has several pages in sight during a per-seat match, for example on a phone and a laptop, one of them plays (#4008): the one that played already, or the one where he pressed Ready or Start before the match. The others stand still (`net.pause`), and the room hears none of their moves. They show the card of a pause in his own name (`match.pause`, sent to them alone). Resume there brings the match to that page, and the one before it stands still. A page that joins plays at once and stands still only when the one before it is heard again, because a page whose network has changed joins before its old connection counts as dead. A paired device that joins for the first time in a match takes the seat, because it has no such card. When it only connects again, the page he chose meanwhile keeps the seat.

While a prepared pause waits, the room sends `net.pause.prepare` once a second to every page that has not acknowledged it. The app holds a page that opens during a pause, and its game's clock then starts only when it hears the boundary again.

## Seats and teams

- The room assigns seats; a client never does. `grant.seat` is only a claim about the joining user's own seat, and a claim the room does not recognise is `SEAT_TAKEN`.
- A seat is `{ seat, userId, name, team, connected, ready, forfeited }`. Numbering is stable for the life of the room; the occupant can change.
- Teams are a property of the seat number: `teams: 'none'` gives every seat team 0, `teams: 'alternate'` gives seat *n* team *n % 2*. `teams: 'custom'` is not implemented and is rejected at create.
- Spectators are `state.spectators: string[]` — user ids with no seat and no authority. A room admits them only when created with `spectators: 'on'`; otherwise a join past `maxPlayers` is `ROOM_FULL`.
- `maxPlayers` is clamped to 1…8 (default 4). Every seat row is created with the room, so a full room is visible before anybody joins.

## The epoch: one match, one derived tick

`net.start.request` (primary seat only) mints an epoch when every occupied, connected, non-forfeited seat is ready, or unconditionally with `force: true`. The room then publishes:

```
tick(now) = floor(((pausedAt || now) - startAt) * 60 / 1000)
```

in `net.tick` at 1 Hz, and in every `net.start`, `net.pause`, `net.resume`, `net.epoch.end` and late-join `welcome`. `startAt = now + 1000 ms`; the room cannot measure RTT and does not try.

A pause records `pausedAt`; a resume shifts `startAt` by the paused duration. The tick therefore freezes while paused and continues from the same value afterwards — there is no counter to reconcile, and the room never steps a simulation. `net.end.request` (primary only) ends the epoch: every seat number is kept, every forfeited seat is released, every `ready` returns to `false`, and the room goes back to the ready check.

## Event routing

A protocol-2 `net.event` carries `{ epoch, id, seq, from, target, to?, team?, round?, data }`. The room validates the envelope and size caps, re-stamps `from` with the sender's seat, validates `to`/`team`, and routes:

| Message | Recipients |
| --- | --- |
| `net.inputs`, `net.state`, `net.checksum`, `net.timing`, `net.recovery` | every other seat in the epoch |
| `net.event` `target: 'all'` | every other seat and every spectator |
| `net.event` `target: 'seat'` | the sessions of seat `to` |
| `net.event` `target: 'team'` | the sessions of the seats on team `team` |
| `net.recovery.request` `scope: 'shared'` | the primary seat |
| `net.recovery.request` `scope: 'seat' \| 'events'` | the named seat |
| `net.signal` | the sessions of seat `to` |

Delivery never returns a message to its sender: it has already applied it locally. `data`, `frames`, `snapshot` and `events` are relayed byte-identical and never parsed. Ordering is the transport's per sender; order across senders is not guaranteed, so a game orders by `round` and its own sequence.

A duplicated `net.event` is applied once by the **client**, not the room: `EventInbox` in `packages/contracts/src/net-events.ts` dedupes `(from, id)`, reports a sequence jump as a gap, and answers `missing()` for the recovery request. A relay that deduped would be interpreting.

A `net.recovery.request` that a page has repeated is not passed on while the page it asks has said nothing since (#4008). The first one waits for it in its connection, and a phone that wakes up would answer all of them at once.

## Disconnects: pause, rejoin, forfeit

Every seat has a window, the creator's included: 60 s in a running match, 30 s in a lobby. A window that is open when a match begins or ends starts over. A match that begins while a player is offline pauses at its first tick, as if he had dropped then, so the others see who is missing and may vote.

| Moment | Room |
| --- | --- |
| a seat's last session drops | `connected: false`, `net.seat`/`net.seat.offline`, window armed; a running epoch pauses for everyone (`pauseOnDisconnect`, default on) |
| the drop happens before `startAt` | the start is cancelled: `net.start.cancel { reason: 'seat-offline' }` |
| the same user joins again inside the window | seat re-bound, a unicast `net.start` + `net.tick`, and the match resumes when no seat is still offline: `net.resume` carries the shifted `startAt` |
| the window expires during a match | `forfeited: true`, `net.seat`/`net.seat.forfeit`, primary re-elected when it was that seat. If nobody else is connected then, the first one who comes back becomes the primary |
| the window expires without a match | the seat is emptied and kept for its account |
| a session leaves with `CloseCode.CONSENTED` | the same immediately, no window; an emptied seat is not kept |
| every window of a match expires | the match ends, and the room is a lobby again for those who come back |
| the last player leaves on purpose | `ended { reason: 'abandoned' }` |

A seat is offline only when it has no sessions left, so two devices on one seat count as one. The creator's departure follows exactly the same rule: there is no "host leaves, room ends" in protocol 2. `pausedForHost` stays an editing-phase rule and never fires during a match.

Before a match and after it, there is nothing to forfeit (#3857). An emptied seat holds up nobody's start, and its account gets it back with an ordinary join: from the same page, by link or by code. A newcomer gets another seat first, then an absent guest's, never the creator's. A room that everybody has left lives for another 15 minutes (`lobbyIdleSec`), long enough to send an invitation from another app; during a match it is 5 (`idleDisposeSec`).

The forfeit *policy* (`continue` / `skip` / `surrender`) is the game's: the room announces who forfeited and when, every client applies the same policy to the same ordered announcement, and a policy that must end the match reaches the room as the primary's `net.end.request`.

## Joining during a match

In host mode a newcomer drops in during a match. In a per-seat match every page waits for the input of every seat, so a new seat would stop it until its page has loaded, and end it when that page closes (#3875). Such a match takes in only the players who have a seat in it, also while its host is in the editor:

| Who joins during a per-seat match | Answer |
| --- | --- |
| a player inside his window, or on a second device | his seat |
| anybody else who has a seat once it is over: a friend with the link, a player who left or was away too long, one the start did not wait for | `ROOM_FULL` with status 425 (`MATCH_RUNNING_STATUS`): his page asks again every two seconds and is in when the match ends |
| somebody for whom no seat stays free | `ROOM_FULL` with status 429 |
| anybody without a seat, where the room takes spectators and no seat is empty now | he watches |
| a player who was sent out | `SEAT_TAKEN` |

The refusal comes before the join, so the players of the match hear nothing of it. An app from before reads "Room is full".

## Ruleset pinning

`rulesetHash` is computed **by the client** from the simulation-relevant manifest fields and sent at create and at join. The room compares the two strings and nothing else: equal, or either side absent, passes; two different pins are `RULESET_MISMATCH { expected }`. The room never reads a manifest, so it cannot compute the hash itself.

## Paired devices

A paired handheld joins with a grant that also carries `deviceId` and `buildId`. The API issues one only for a `playing` room. The room also requires protocol 2 and the grant's build, refuses it while the owner has switched the room to editing, and drops seated devices at that switch. A device never holds the editor session.

Removing a device calls `POST /internal/devices/:deviceId/revoke`: its sessions are closed and its earlier grants are refused. The seat belongs to the account, so it gets the ordinary rejoin window and the account's browser keeps or retakes it.

## What the room never gains

No simulation, no checksum comparison, no arbitration, no snapshot storage, no per-game module loading, no `eval`, and no reading of `data`, `frames`, `snapshot` or `events`. It also never gains matching, room discovery, chat, tournaments, a round engine, or persistence of gameplay state.

## Tests

`pnpm --filter @ogm/rooms test` runs the 775 lines of protocol-1 relay tests unchanged beside the protocol-2 suites. The v1 assertions are the proof that protocol 2 is additive; `services/rooms/test/helpers.ts` speaks whatever protocol the room under test runs.
