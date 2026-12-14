# External games IMP-14: server exception for OpenFront multiplayer (#1391)

Research, 2026-12-10. OGM core main at `0a9146128`. OpenFront read at
[`openfrontio/OpenFrontIO@db3ad539`](https://github.com/openfrontio/OpenFrontIO/tree/db3ad539890262d14743ac88acad2166df25e127)
(2026-12-10), the same commit #1377 (PR #2414) read. Docs only: no code, fork, install, adapter, server, deployment,
catalog entry or ticket comes from this page.

**Status.** Research is complete for #1391. The external-game queue resumed on 2026-12-11. A separate decision is
still needed on any server exception, OGM rooms protocol change, or public lobby scope.

**What this page answers.** IMP-14 in the 11-26 context dump (`docs/research/2026-11-26-armor-voice-external-games/
context-dump.md`, `research` branch, sections 5.4, 8 "When the existing database can replace a backend" and 9). For one
selected high-value game: list what the server really does, draw the client/server boundary, estimate the operating
cost, and keep the rule that "a database swap cannot replace authoritative simulation".

**What it does not cover.** How to play OpenFront unchanged is #1376 (PR #2413, card 15). The solo integration
(worker sim, `toggle_pause`, saves, hosting) is #1377 (PR #2414, §3.3). Browser runtime, isolation and audio are #1385.
Luanti is #1388. Private commercial data is #1389. This page links to them and does not repeat them.

**Labels.** **Fact**: read in source or docs at the pinned commit. **Proposed**: a recommendation, not decided.
**Open**: Kevin or a build test decides. Nothing was built or run. Every OpenFront claim is from its source and docs,
not from a live test.

## 1. Answer in one screen

1. **Selected game: OpenFront, multiplayer mode.** Kevin liked it (11-26 export row 15). Multiplayer is what the game is
   (#2413 card 15: "online-first"; public lobbies). #2414 already names it the main #1391 case. See §2 for the
   comparison with the other liked games.
2. **OpenFront's server is not an authoritative simulation.** Every client runs the same deterministic engine in a Web
   Worker. The server collects player "intents" for 100 ms, then sends the whole bundle to every client as a "turn"
   (`docs/Architecture.md`; `ServerEnv.turnIntervalMs()` returns `100`; `GameServer.endTurn()`). **Fact.** So the 11-26
   line "OpenFront multiplayer … still need[s] game simulation" needs a correction: it needs a **turn orderer**, not a
   simulation server. The DB-swap rule still holds, because a database cannot order turns or relay them live.
3. **That is nearly the job OGM's rooms service already does.** `services/rooms` is a relay with no game code, seats,
   pause and a derived tick (`services/rooms/README.md`). OpenFront needs four things the room does not have yet: one
   **ordered turn per 100 ms** for every seat, a **turn log** for rejoin, **more than 8 seats** for public lobbies, and a
   **game socket from the frame** if the upstream server were kept. See §4.
4. **Recommendation (proposed): no separate OpenFront server.** Scope multiplayer to private matches of 2–8 people,
   with the game's AI nations filling the map. Carry it over OGM rooms with a new, game-neutral "ordered turns" room
   option. It uses the existing rooms process and adds no billed provider. CPU, network and memory headroom on that
   process still need measuring. Public lobbies, ranked,
   clans, cosmetics, stats and the upstream API are dropped. Keeping the upstream Node server as a scoped exception is the
   fallback (§5, option B). It costs one more process on the NUC and a second WebSocket origin.
5. **The one decision to make before any build:** OGM's netcode design rule 1 says the room "relays, validates envelopes
   and routes". An ordered-turn option adds a timer and a per-room buffer of opaque bytes to the room. It still runs no
   game code. Whether that is still a relay is an architecture call. It is recorded in §9 with a recommendation.

## 2. Which game, and why

Kevin did not pick the game. The ticket says "a selected high-value game". Picked from Kevin's 26 likes, by four
questions:

- Does the valuable mode need a live server?
- Is that server known well enough to research now?
- Is the solo path viable, so multiplayer is the next question and not the first?
- Does a parallel ticket already cover it?

| Liked game           | What its online mode needs                                                                                            | Why not selected here                                                                                                                                                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenFront**        | Live turn ordering for every match; the upstream API for auth, stats and lobbies (§3)                                  | **Selected.** Online play is the game's identity. The server is open source and documented (`docs/Architecture.md`, `docs/MultiServer.md`). The solo path is already mapped by #2414.                                                                 |
| Mineclonia/VoxeLibre | A shared world needs an authoritative Luanti server and a browser network bridge (11-26 appendix §3.1, §3.26)          | Solo is not viable yet: threads, JSPI and about 1.875 GiB initial memory (#2414 §3.6; #1388). A shared-world server is a later question, after #1388.                                                                                                |
| Unciv                | Async multiplayer is "simple save file up/download" to a file server (`docs/Other/Multiplayer.md`, `UncivServer.kt`)   | Not a server exception: the server only stores files, so OGM storage could replace it. This is the one case where "a DB swap" is enough. The web build has multiplayer disabled (WEB-003, #2414). #1387 covers Unciv.                               |
| Freeciv, Wesnoth     | Optional native multiplayer servers; the liked browser routes run solo in local workers (11-26 appendix §3.11, §3.16) | Multiplayer is optional, not the game's identity; solo carries the value.                                                                                                                                                                             |
| Warzone 2100         | Online play is absent from the web edition (11-26 appendix §3.10)                                                      | Nothing to keep; campaign and skirmish are local.                                                                                                                                                                                                      |
| Cayley, pmndrs Racing | Third-party map/weather data; a Supabase leaderboard (#2414 §3.2, §3.8)                                               | Not game servers. These are external services to drop or replace with OGM data (leaderboard) or a bounded data plan (Cayley). #2414 lists them under #1391; one line each is in §8.                                                                   |

**Executor: which game should the server-exception research study? Recommendation: OpenFront multiplayer.** It is the
only liked game whose main mode needs a live server and whose server can be read and reasoned about today. Shared Luanti
worlds are the natural second case once #1388 proves solo.

## 3. What the OpenFront server does today

The game has four parts (`docs/Architecture.md`): client, core (the deterministic engine), server ("coordination and
relays of intents"), and api ("a closed source Cloudflare Worker that handles auth, stats, game data storage, cosmetics,
and monetization"). **Fact.**

### 3.1 The match loop

1. A player acts. The client sends an intent (attack, build, alliance request) to the game server
   (`docs/Architecture.md`, "Flow").
2. The server checks who may send it (`IntentAuthorization.ts`) and caps its size at 2,000 bytes
   (`ClientMsgRateLimiter.ts:6`).
3. Every 100 ms, `endTurn()` turns the queued intents into `{ turnNumber, intents }`, adds it to `this.turns` and sends
   it to every active client (`GameServer.ts:1988–2021`).
4. Each client passes the turn to its engine worker, which runs one tick and sends render updates back.
5. Every 10 ticks the engine adds a state hash (`packages/engine/src/game/GameImpl.ts:698`). Clients report it. The
   server compares hashes, takes the most common one and tells any outlier it has desynced (`DesyncDetector.ts`).

The server never steps the simulation during a match. **Fact.**

### 3.2 Everything else the server does

| Function                                                     | Where (pinned commit)                                                     | Class for OGM (proposed)                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Turn clock and ordering, 100 ms                              | `GameServer.ts` `endTurn()`; `ServerEnv.ts:141`                           | **Essential.** Something must order every player's intents into one turn.                                       |
| Intent authorization (only the lobby creator may pause, kick) | `IntentAuthorization.ts:185–193`                                          | **Essential, small.** Seat and creator checks; OGM rooms already stamp the sender's seat.                      |
| Rejoin: resend all turns since `lastTurn`                    | `GameServer.ts:957–1045`, `Rejoin.ts`                                      | **Essential.** Without it a reload ends the player's match.                                                    |
| Disconnect marking (`mark_disconnected` intent added to a turn) | `GameServer.ts:2557–2560`, `checkDisconnectedStatus()`                    | **Essential.** Must land inside a turn so every engine sees it at the same tick.                               |
| Pause (private, unlisted games; creator only)                | `GameServer.ts:659–672`                                                   | **Essential.** Maps onto OGM's seated-player pause (§4).                                                       |
| Desync detection from client hashes                          | `DesyncDetector.ts`, `GameServer.ts:2810–2845`                            | **Keep, client-side or relay-only.** OGM rooms already relay `net.checksum`.                                   |
| Winner vote; server replays the whole game if clients disagree | `Consensus.ts`, `WinnerReplay.ts` (subprocess, 2 GiB heap cap, 30 min)   | **Drop.** It only feeds ranked stats. It is also the one place the server runs game code.                      |
| Archive game record to the API                               | `Archive.ts:49` (`POST {api}/game/{id}`)                                  | **Drop or replace.** OGM could keep a match summary; full records feed replays (later).                       |
| Login: JWT from the API, JWKS fetch                          | `jwt.ts`, `ServerEnv.ts:112–139`; `docs/Auth.md`                          | **Replace** with OGM's room grant (`OGM_WS_TOKEN_SECRET`).                                                     |
| Join check: Cloudflare Turnstile and name censor via the API | `JoinVerify.ts`, `Censor.ts`                                              | **Drop.** Private matches among signed-in OGM users; Turnstile would be a new third-party service.             |
| Public lobbies, map playlist, matchmaking, ranked check-in   | `MapPlaylist.ts`, `MasterLobbyService.ts`, `RankedCheckin.ts`, `LobbyCoordinatorClient.ts` | **Drop** for the recommended scope.                                                                            |
| Cosmetics, clans, privileges, paid queue                     | `Worker.ts:336–338`, `Privilege.ts`, `ClanOverflow.ts`, `LobbyQueuePayment.ts` | **Drop.** API-hosted cosmetics are proprietary (`LICENSING.md`).                                               |
| Cluster check-in, multi-server routing                       | `ClusterCheckin.ts`, `Master.ts`, `docs/MultiServer.md`                   | **Drop.** One room process is enough.                                                                          |
| Optional security module                                     | `Gatekeeper.ts` (no-op when the private submodule is absent)              | **Drop.** It is not in the public repo (`src/server/gatekeeper` is an empty submodule).                         |

**Running without the API is supported upstream.** `npm run dev` starts client and server with no API. Auth then falls
back to the player's persistent ID (`docs/Auth.md`, "Development Mode"; `package.json` `start:server-dev`). There is
also a stub API for replays (`scripts/replay/stub-game-api.mts`). **Fact.** So the closed API is not needed to play a
match. It is needed for accounts, stats and public lobbies.

### 3.3 Where the client can be cut

`src/client/Transport.ts` already has two back ends: `connectLocal()` drives `LocalServer` (solo and replays), and
`connectRemote()` opens the game WebSocket (`Transport.ts:455–458`). `isLocal` is chosen from the game type
(`Transport.ts:324–326`). `LocalServer` reproduces the server's turn loop in the browser (`LocalServer.ts:50`, turn
check at 94–111, `endTurn` at 277). **Fact.** A third back end, "connect through the OGM host", is the natural seam for a
shim. The engine, the `Turn` shape and the worker protocol stay unchanged.

## 4. Fit with OGM's rooms service

| OpenFront needs                          | OGM rooms today                                                                                                                        | Gap                                                                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| No game code on the server               | Design rule 1: "No game code on the server" (`docs/plans/netcode-platform.md` §2); §3.7 rejects a server-authoritative mode             | None, if winner replay is dropped. **Fact.**                                                                                              |
| One ordered turn every 100 ms            | Relays per sender; "order across senders is not guaranteed, so a game orders by `round` and its own sequence" (`services/rooms/README.md`) | **Gap 1.** Lockstep needs one order shared by everyone. See §5.                                                                         |
| Authenticated seats, sender stamping      | Seat table, `from` re-stamped by the room, grants signed with `OGM_WS_TOKEN_SECRET`                                                  | None.                                                                                                                                     |
| Same build on every client               | Room pin `(gameId, branchId, buildId)` plus `rulesetHash` (`RULESET_MISMATCH`) (`docs/plans/netcode-platform.md` 621–624; `services/rooms/README.md`)                      | None. This matters: the engine is deterministic only within one build (`docs/Replays.md`). An agent edit to the fork changes the build. |
| Pause by a player                        | Protocol 2: a seated player may pause; countdown on resume                                                                              | Small. Map OGM pause/resume onto the game's `toggle_pause` intent at a turn boundary.                                                    |
| Rejoin with all past turns               | 30 s seat rejoin window; the room stores no history; `recoveryBytes` is 65,536 (`packages/contracts/src/room.ts`)                       | **Gap 2.** The room needs a turn log, or the primary seat sends a snapshot larger than 64 KiB.                                         |
| Hash comparison                          | `net.checksum` relayed to every other seat, 128 bytes, 4/s                                                                              | None for the 10-tick hash at 10 ticks/s (1/s).                                                                                            |
| Lobby size                               | `maxPlayers` clamped to 1–8 (`LIMITS_V2.maxPlayersCeiling`)                                                                             | **Gap 3** only for public lobbies, which scale with map land (50 per million land tiles, `packages/shared/src/MapPlayerCounts.ts:5–10`). |
| Game socket                              | Games talk to the room through the host bridge (`net.*` in `packages/contracts/src/bridge.ts`); frame CSP is `connect-src 'self' blob: data:` (`packages/contracts/src/game-headers.ts:19`) | **Gap 4** only if the upstream server is kept: the frame cannot open a socket to it.                                                   |

## 5. Options

### Option A (proposed): ordered turns in OGM rooms, private 2–8 player matches

- **The room** gains a game-neutral `turns` option at room create: a turn period (100 ms for OpenFront) and a byte cap.
  While a match runs, it queues each seat's opaque `net.inputs` payload with the sender's seat. Each period it sends one
  `net.turn { n, entries[] }` to every seat, including the sender. It keeps the epoch's turns, so a rejoining seat gets
  `net.turn` from its last seen `n`. It never parses `data`. Pause stops the turn clock, as `endTurn()` does upstream.
- **Seat events become turn entries.** A disconnect or forfeit goes into the next turn as a room entry. The shim turns
  it into the game's `mark_disconnected` intent. Every engine then sees it at the same tick.
- **The OpenFront fork** gets a third `Transport` back end that sends intents over `gm.net` and feeds `net.turn` to the
  worker as `Turn` messages (§3.3). Lobby setup becomes the OGM room's ready check plus a host-chosen config. AI nations
  fill the map, as in a private lobby upstream.
- **Dropped:** public lobbies, ranked, clans, cosmetics, Turnstile, archive, winner replay, the closed API.
- **Cost:** no new process, host, port, secret or billed provider. Each room makes 10 turns per second and delivers
  each turn to every active seat. §5.1 gives the budget for eight seats. Shared host headroom is unmeasured.
- **Why:** it keeps one multiplayer stack, follows "no game code on the server", and serves any future lockstep game
  (RTS, turn-based), not just OpenFront.

### Option B (fallback): keep the upstream game server as a scoped exception

- Run the fork's server (Node 24, `npm run start:server`; the image adds nginx and supervisor, `Dockerfile`) as one more
  process on the NUC. Run it in dev-style mode without the API, or behind a small shim that checks OGM grants instead
  of upstream JWTs.
- Needs Gap 4 fixed: either a CSP `connect-src` exception for that one origin in that game's frame, or the web app
  relays a raw socket through the bridge. Both widen the games host's security policy.
- Keeps upstream behaviour exactly (public lobbies and more than 8 players become possible), but adds a second
  multiplayer stack to run, patch and keep in lockstep with each client build. A version mismatch must redirect or
  refuse (`docs/MultiServer.md`, routing rule).
- **Cost:** no new paid service. Running cost is one always-on Node process and one more public WebSocket route on
  hardware OGM already uses. Upstream says "one machine handles current load" for the public game
  (`docs/MultiServer.md`). That is not a measured figure for OGM's use. **Unmeasured.** Ops cost is the larger cost: a
  second deploy, logs, TLS route and a security review.

### Option C: solo only

#2414's solo path (`LocalServer`, `toggle_pause`, no server). It is the floor for the first integration whatever is
chosen here, and it loses the game's main mode.

**Recommendation: start with Option C.** Add Option A if Kevin plays OpenFront (#1376 impressions log) and wants
private multiplayer. Consider Option B for public lobbies after explicit approval of the process, the CSP change,
and its ongoing operation.

### 5.1 Capacity estimate for Option A

At 100 ms per turn, a one-hour match produces 36,000 turns. An eight-seat room sends 80 copies per second, assuming
one connected session per seat and no spectators. The following figures model encoded payload size, excluding
transport overhead and runtime object memory. The two row sizes are assumptions, pending a measured trace.

| Encoded bytes per turn | Outbound payload per eight-seat room | One-hour replay payload | Last 30 seconds |
| ---------------------: | -----------------------------------: | ----------------------: | --------------: |
| 256                    | 20 KiB/s                            | 8.8 MiB                 | 75 KiB          |
| 4,096                  | 320 KiB/s                           | 140.6 MiB               | 1.17 MiB        |

A 4,096-byte turn already represents only eight times the current protocol-2 `inputsBytes` limit, before any
framing overhead. The default 30-second rejoin window is a seat reservation, as defined by `LIMITS_V2.seatReconnectSec`.
It does not bound how much history a refreshed client needs. A fresh client without a retained simulation must
recover from a checkpoint plus ordered turns, or replay from turn zero. Even the 256-byte row's last 30 seconds
exceeds the current 64 KiB `LIMITS_V2.recoveryBytes` limit. Keep one bounded hot log per epoch and require an
explicit recovery protocol before offering refresh-and-rejoin. The existing rooms design deliberately stores no
history, so the architecture approval needs to cover that change as well as the turn clock.

For an approved local prototype, record encoded turn sizes, maximum and p95 fan-out time, host CPU and RSS under
concurrent rooms, and recovery bytes and time on a reload. Test saturation and oversized input against a declared
byte and room cap. Keep solo as the integration path until a test on comparable hardware establishes capacity.

## 6. Client/server boundary (Option A)

| Runs where                     | What                                                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Every client (game frame)      | Engine worker (whole simulation), rendering, input, hash every 10 ticks, intent authorization for its own seat (UI)   |
| Host page (OGM web app)        | Room connection, grants, pause menu, seat presence; relays `net.*` through the bridge                                 |
| OGM rooms process              | Seats, ready check, turn clock, ordered turn log per epoch, relay of `net.checksum`; no game code, no parsing of data |
| OGM API and database           | Users, room creation, grants. Optionally a match summary per game (winner, duration) through the existing API         |
| Nothing                        | No OpenFront server, no Cloudflare API, no Turnstile, no CDN; the fork's assets are served from the games host        |

A database swap would not remove anything on the "rooms process" line. That line is live ordering, not storage.
**Fact.**

## 7. Interfaces (future, not authorized)

- **Consumes:** the OGM host contract (`GameModule`, `net.*` bridge messages), protocol-2 seats and pause
  (`services/rooms`); OpenFront's `Transport` and worker `Turn` contract at the pinned commit.
- **Would provide:** a room `turns` option and `net.turn` message (contracts and rooms); an OpenFront L2 shim
  "OGM transport" (#2414's layer model); a turn-log size limit in `LIMITS_V2`.
- **Licence duties for any hosted fork (fact, `LICENSE` section 7 and AGPL section 13):** offer the modified source to
  network users (a visible source link), keep "© OpenFront and Contributors" visible, and do not use "OpenFront" as the
  primary title or imply endorsement. Do not ship `/proprietary` assets (`LICENSING.md`). The build copies
  `proprietary/` (`Dockerfile`, `vite.config.ts` 282–283), so the fork's build must drop it.

## 8. The other #1391 items from #2414, briefly

- **Shared Luanti worlds:** an authoritative Luanti server plus a browser network bridge. That is a real server
  exception. Defer until #1388 proves solo; then repeat §3 for the Luanti server.
- **pmndrs Racing leaderboard:** a Supabase client against a hard-coded upstream project (#2414 §3.2). Replace with an
  OGM high-score API or a local best time. Storage only, so a DB swap is enough. Never reuse the upstream project.
- **Cayley live data:** map, elevation, weather and airport providers with their own terms (#2414 §3.8). This is a data
  licence question, not a game server. Options are a bounded pre-packaged region or an approved data path.

## 9. Open questions

| Question                                                                               | Recommended default                                                                                                       | What changes if answered differently                                                                                                     |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Which game is the server exception for? (Executor; ticket left it open)                 | OpenFront multiplayer                                                                                                     | Luanti shared worlds: wait for #1388, and expect an authoritative server, not a relay.                                                   |
| Is a turn clock and an opaque turn log in the room still "a relay"? (architecture)      | Yes: it orders and stores bytes it never parses or runs, so design rule 1 holds. Record it in the netcode decision log.  | No: Option A is out; Option B becomes the only multiplayer route and needs explicit approval for a process and a CSP exception.        |
| Does Kevin want OpenFront online at all? (Kevin, after playing)                         | Ask only after his #1376 impressions; solo first                                                                          | If he only plays solo, this ticket closes as research with no build.                                                                     |
| Public lobbies or friends only? (Kevin)                                                 | Friends only, 2–8 seats, AI nations fill the map                                                                          | Public lobbies need more than 8 seats and matchmaking: Option B, or raising the room ceiling for one game.                               |
| Keep match history or replays? (later)                                                  | Not in the first build. A match summary through the existing API is enough.                                               | Full records need turn-log export and the 24 MB-class replay store (`docs/Replays.md`).                                                  |

## 10. Evidence a future build must produce (not authorized now)

| Scenario                    | Input                                                      | Expected                                                                                     |
| --------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Two-seat match stays in sync | Two browsers, same build, 10 minutes of play               | No desync message; hashes match every 10 ticks                                               |
| Reload mid-match            | One seat reloads at turn ~3,000                            | It rejoins from the turn log within the 30 s window and continues with matching hashes      |
| Pause                       | Seat pauses from the OGM menu, resumes after 60 s          | No turns while paused; both engines resume at the same tick                                  |
| Disconnect                  | One seat closes the tab                                    | Its player is marked disconnected in the same turn on every client                           |
| Build mismatch              | Seats on two fork builds                                   | Join refused by the room's build pin, no desync                                                   |
| Turn-log size               | A 60-minute 8-seat match                                   | Log size and room memory recorded; under the chosen cap                                      |

## 11. Risks

- **Determinism across browsers.** Upstream relies on it already (`docs/Replays.md`; hash checks). The first two-seat
  test should mix Safari and Chrome.
- **Turn-log growth.** Unmeasured. Mitigation: cap per room, and a snapshot from the primary for very long matches
  (needs chunked recovery above 64 KiB).
- **Upstream churn.** The server changes fast (`docs/GameServerRefactor.md`, `docs/MultiServer.md` in progress). Option A
  depends only on the client `Transport` and the `Turn` shape, which is smaller than tracking the server.
- **Licence.** AGPL source offer and section 7 notices must be in the fork's UI before any hosted match (§7).

## Sources

OpenFront at
[`db3ad539890262d14743ac88acad2166df25e127`](https://github.com/openfrontio/OpenFrontIO/tree/db3ad539890262d14743ac88acad2166df25e127):
`docs/Architecture.md`, `docs/Auth.md`, `docs/MultiServer.md`, `docs/Replays.md`, `docs/GameServerRefactor.md`,
`LICENSE` (AGPL-3.0 plus section 7 terms), `LICENSING.md`, `Dockerfile`, `supervisord.conf`, `package.json`,
`vite.config.ts`, `src/server/{GameServer,ServerEnv,IntentAuthorization,ClientMsgRateLimiter,DesyncDetector,Consensus,
WinnerReplay,Archive,jwt,JoinVerify,Censor,Rejoin,Gatekeeper,Worker,MapPlaylist,ClusterCheckin}.ts`,
`src/client/{Transport,LocalServer}.ts`, `packages/engine/src/game/GameImpl.ts`,
`packages/engine-api/src/Schemas.ts`, `packages/shared/src/MapPlayerCounts.ts`.

Unciv at [`5a2e2548`](https://github.com/yairm210/Unciv/tree/5a2e2548eef1a31c52b76b9c1ebe60889cd8ebd7):
`docs/Other/Multiplayer.md`, `server/src/com/unciv/app/server/UncivServer.kt`.

OGM (core main `0a9146128`): `services/rooms/README.md`, `docs/plans/netcode-platform.md` (§2, §3),
`docs/research/497-rooms.md`, `packages/contracts/src/room.ts` (`LIMITS_V2`), `packages/contracts/src/net.ts`,
`packages/contracts/src/bridge.ts`, `packages/contracts/src/game-headers.ts`.

Related research: 11-26 context dump (`research` branch); #1376 (PR #2413,
`docs/research/2026-12-10-external-games-play-originals.md`); #1377 (PR #2414,
`docs/research/2026-12-10-external-games-integration-families.md`).
