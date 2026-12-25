# One multiplayer module for all games

Steps 1 and 2 of #4142: what exists, and the interface it should become. Read at main `bcaa6339`, December 25, 2026. Nothing
in this document changes how live rooms behave.

## The short version

**Today** one game, Blobs, plays online, and it works. Most of what makes it work was written for every game: invitations,
seats, ready and start, pause for everybody, coming back to the same seat. No rule and no `if` in the room is about Blobs;
its name appears once, in a comment.

**The problem** is that the live path was only ever proven with one kind of game. In a puzzle, little is sent and every
device can work out the whole match by itself. In an action game, positions change all the time and one device has to say
what is true. An older path for that exists, but there the creator always leads, and when the creator leaves, the room ends.

**The plan** is three layers. Each knows only the one below it.

| Layer | In plain words | Example |
| --- | --- | --- |
| Module | Gets people into a room, keeps their seats, carries messages, pauses, picks who leads | "Seat 2 lost the connection and has 60 seconds" |
| Engine shim | Translates the network calls an engine already has | "This LÖVE game wants to send a packet to player 2" |
| Game adapter | Says what is sent, how often and how important it is | "Positions 20 times a second, a hit exactly once" |

**A game picks one of two ways to play together:**

1. **Shared steps.** Only button presses travel. Every device plays the same match step by step, so everybody waits for the
   slowest. Good for puzzles and board games.
2. **One leads.** One player's device decides what happens and tells the others. They show it smoothly and move their own
   player at once. If the leader leaves, another device goes on from the last picture it got. Good for action games.

**And two kinds of messages:** *reliable, in order* for things that must not get lost (somebody joined, a hit, an item),
and *newest wins* for things that are out of date a moment later (positions). An old position is thrown away, never waited
for.

**What a player will notice:** nothing at first. Blobs moves onto the module without a visible change. After that, a second
kind of game can go online, and every fix helps all games.

**What needs a decision:** see [Open decisions](#open-decisions). Each has a recommendation; none blocks the next step.

---

## 1. What exists

*General* means any game can use it as it is. *One way* means it is general, but only for shared steps or only for one
leads. *One game* means it is shaped by one game.

### Contracts and room protocol

| Part | Where | Verdict |
| --- | --- | --- |
| Invitation token: make and check | `packages/room-protocol/src/grant.ts` | General |
| Sending limits per kind of message | `packages/room-protocol/src/rate.ts`, `services/rooms/src/rate-limits.ts:4-33` | General mechanism; the kinds are fixed message names, not channels of a game |
| Checks of input and design messages | `packages/room-protocol/src/validate.ts`, `presence.ts` | Editor, not multiplayer play |
| Seat, start, pause and resume messages | `packages/contracts/src/net.ts:77-87`, `:178-188`, `:223-289` | General |
| Input, state, checksum, timing and recovery messages | `packages/contracts/src/net.ts:92-168` | One way: shared steps |
| Older `input`, `snapshot`, `event` messages | `services/rooms/src/game-room.ts:389-401` | One way: one leads, with the creator's page as the leader |
| Manifest: `net`, `maxPlayers`, `minPlayers`, `lobbyInGame` | `packages/contracts/src/net.ts:36-56` | General, but no channels and no limits of a game's own |
| Size and rate limits | `packages/contracts/src/room.ts:18-65` | General mechanism; the numbers fit small states (state 8 KB, 10 a second) |
| Step rate of 60 a second | `packages/contracts/src/room.ts:68` | General, but a constant and not a declaration |
| Transport with the channels `input`, `state`, `event` | `packages/contracts/src/transport.ts:13`, `:39-47` | General. The nearest thing to the target channels |

### Rooms service

| Part | Where | Verdict |
| --- | --- | --- |
| Joining, refusals, matching builds | `services/rooms/src/game-room.ts:156-205` | General |
| Seat table, teams, who leads ("primary") | `services/rooms/src/seats.ts:14-51` | General. The lowest connected seat leads |
| Ready, start, common start time, seed | `game-room.ts:972-1020`, `services/rooms/src/epoch.ts:19-48` | General |
| The match's step from the clock, frozen in a pause | `epoch.ts:29-42` | General |
| Who gets a message (all, one seat, a team, the leader) | `services/rooms/src/routing.ts:43-98`, `game-room.ts:1090-1111` | General. The room never reads the content |
| The sender's seat is stamped by the room | `services/rooms/src/messages.ts:4-15` | General |
| Waiting for a lost player, then giving the seat up | `game-room.ts:602-653`, `:941-961`; times in `services/rooms/src/lifecycle.ts:19-52` | General |
| The same place again in the next match | `services/rooms/src/kept-seats.ts:18-113` | General, but it asks "shared steps?" (`:25`, `game-room.ts:236`) |
| A new leader when a seat is given up | `game-room.ts:964-970` | General, but only by seat. Nothing hands a state over |
| Pause for everybody at a common step | `game-room.ts:695-927` | One way: the common stop is for shared steps only (`:741`); otherwise the clock just stops |
| No pause in the lobby | `game-room.ts:680-682` | One way: shared steps only |
| A connected player whose game is silent counts as gone | `services/rooms/src/silent-seats.ts`, `game-room.ts:1175` | One way: works only where every player always sends |
| Nobody new during a match | `kept-seats.ts:32-34` | One way: right for shared steps, too strict for one leads |
| When the creator leaves an older room, it ends | `game-room.ts:324-329` | One way: this is what one leads has today |
| A page that comes back first sees only its own seat | `kept-seats.ts:119-122`, `game-room.ts:556-560` | Close to one game: it exists because a game's lobby sends its choices again when somebody sits down |
| Pause for builds older than the common stop | `game-room.ts:764-778` | One game: only already published builds need it. The one place that names Blobs (`:760`) |
| Editor: design changes, drafts, presence, phases | `game-room.ts:402-456` | Not multiplayer play. Stays out of the module |

### Host and web app

| Part | Where | Verdict |
| --- | --- | --- |
| Messages between page and game | `packages/host/src/bridge-inbound.ts:16-47` | General: only checks and passes on `net.*` |
| Room messages to game messages and back | `apps/web/src/net/bridge-forwarding.ts:80-205` | General, but a list of names: every new message needs an edit |
| Connecting, coming back, new invitation after a failure | `apps/web/src/net/room-client.ts:62`, `:351-374` | General |
| A match that ended while the page was away | `apps/web/src/net/missed-end.ts` | General |
| Direct connection between two browsers, with the room as fallback | `apps/web/src/net/transport/`, `apps/web/src/net/index.ts:79-101` | General. Used only where a signalling path is given to it |

The host package itself has no multiplayer logic. The issue lists it as part of the module; in fact that part lives in the web app.

### SDK

| Part | Where | Verdict |
| --- | --- | --- |
| `gm.net`: seats, role, start, events, rooms | `packages/sdk/src/net/index.ts:31-76`, `match-requests.ts` | General |
| Choice of the way to play | `packages/sdk/src/net/mode.ts` | General. `rollback` is declared but refused (`index.ts:141-143`) |
| Shared steps: input ahead of time, waiting, pace, recovery | `packages/sdk/src/net/modes/per-seat.ts:45-298`, `foundations/` | One way: shared steps. Nothing in it is about Blobs |
| Checksum and copy of the whole match | `foundations/checksum.ts`, `foundations/resync.ts:35-51` | One way: shared steps |
| Room clock, start gate, seeded random numbers | `foundations/clock-sync.ts`, `foundations/streams.ts` | General |
| Hiding what a player must not see | `packages/sdk/src/net/visibility.ts` | General idea, built for shared steps only (`index.ts:147-151`) |
| One leads: snapshots from the leader | `packages/sdk/src/net/host.ts:40-50` | One way. 20 a second, fixed; the whole state each time |
| One leads: smoothing | `packages/sdk/src/net/peer.ts:85-133` | One way, and it expects a shape: `state.entities[id].p` and `.r` |
| Prediction of one's own player | – | Missing |
| Hand-over of the state to a new leader | – | Missing |
| Statistics | `packages/sdk/src/net/diagnostics.ts` | General; names follow shared steps |

Smoothing by arrival time (`peer.ts:95`) shows network jitter as uneven movement. Smoothing by the snapshot's step does not.

### What Blobs uses

From its public manifest settings and [the hosting measurements](../2026-12-17-multiplayer-hosting/README.md): four seats,
shared steps, input 3 steps ahead, its own board as state 10 times a second, attacks as events. On top come ready, start,
end, pause, coming back, and its own lobby inside the game (`lobbyInGame`).

**Blobs' own:** what is in a board, what an attack does, the lobby's look and the choices in it, best of three.
**Blobs' own, but in general code:** the two rows marked *one game* above. Step 3 can move them: the lobby choices belong in
the game adapter, and the old pause can go when no published build needs it.

Not looked at: the game's source, which is in another repository. The list above is what its manifest and measurements show.

## 2. The target interface

The types are in [`packages/multiplayer/src`](../../../packages/multiplayer/src) and the test kit beside them. There are two
doors, because there are two kinds of games:

- **`Session`** (`session.ts`) carries raw messages. An **engine shim** uses it for a game that brings its own network code.
- **`SharedStepsGame` and `OneLeadsGame`** (`play.ts`) are a few functions that a **game** fills in. The module runs them and
  does the sending, waiting, smoothing and handing over.

### What a game declares

```jsonc
"multiplayer": {
  "version": 1,
  "seats": { "min": 2, "max": 4 },
  "play": {
    "way": "one-leads",
    "stepsPerSecond": 60,
    "snapshotsPerSecond": 20,
    "whenLeaderLeaves": "hand-over",   // or "end-match"
    "leaderAwaySeconds": 5,
    "whenPlayerAway": "play-on"        // or "pause"
  },
  "lateJoin": "play",                  // or "watch", "refuse"
  "holdSeatSeconds": 60,
  "channels": {
    "hits": { "delivery": "reliable-ordered", "maxBytes": 256, "perSecond": 20 },
    "aim":  { "delivery": "newest-wins", "maxBytes": 64, "perSecond": 30 }
  }
}
```

For shared steps, `play` is `{ "way": "shared-steps", "stepsPerSecond": 60, "inputDelaySteps": 3 }`. `manifestProblems()`
says in words what is wrong with a manifest.

### How it behaves

| Topic | Rule |
| --- | --- |
| **Seats** | A number from 0 that stays the player's own. `empty`, `here`, `away` or `given-up`. The room stamps it on every message |
| **Reliable, in order** | Everything arrives once and in order. Such messages and events such as "seat 2 is gone" come in one common order |
| **Newest wins** | May be lost. Never older after newer, never queued. A `key` says what a message replaces, so two objects do not drop each other |
| **Leader** | The lowest seat that is here. Both ways have one: with shared steps it only gives copies and ends the match |
| **New leader** | One leads: after `leaderAwaySeconds`, or at once when the leader leaves on purpose. The new one gets `takeOver(last snapshot)`. Who comes back gets the seat again, not the lead |
| **No hand-over** | `end-match`: the match ends and every device hears `leader-left` |
| **Pause** | For everybody. The room names a step a moment ahead; all play up to it and none beyond. Going on is announced with a time |
| **Late join** | `refuse`, `watch` or `play`. Shared steps cannot offer `play` (see decision 3) |
| **Coming back** | The same seat within `holdSeatSeconds`. With shared steps the device first gets a copy of the match from one that missed nothing |
| **After coming back** | The device is told where the match stands before it may send again. A match that ended meanwhile brings its end |
| **A device that went wrong** | With shared steps, digests are compared. Who differs from the leader asks for a copy |
| **Leaving** | On purpose: the seat is given up at once. Its last input is the same on every device |
| **Limits** | Size and rate for each channel, from the manifest. A refused message says why |
| **Versions** | A different build or module version does not get into the room |

A game adapter never sees a socket, a retry or a reconnect.

### From today's names

| Today | Target |
| --- | --- |
| `net.authority: 'per-seat'` | `play.way: 'shared-steps'` |
| `net.authority: 'host'`, or no `net` | `play.way: 'one-leads'`, `whenLeaderLeaves: 'end-match'` |
| `maxSeats`, `minPlayers` | `seats.max`, `seats.min` |
| `inputDelayTicks` | `play.inputDelaySteps` |
| `seatStateHz` | Not needed: with shared steps, state is only a repair |
| `spectators: 'on'` | `lateJoin: 'watch'` |
| `capture`, `restore`, `digest` | `save`, `load`, `digest` |
| `snapshot`, `applySnapshot` | `snapshot`, `show` with two snapshots and the amount between them |
| `net.event` | A `reliable-ordered` channel |
| `net.state` | A `newest-wins` channel |
| primary | leader |

Published builds keep their manifests, so the module has to go on reading the old form.

## 3. How an engine's networking maps onto it

A shim for a game with its own network code uses `Session` and the way *one leads*. It adds no rules of a game. The engine
documentation could not be opened from the machine this was written on. The calls below are from knowledge of the engines
and **must be checked against the pinned engine version** before the shim is built.

### LÖVE: ENet and UDP

A browser page cannot open a UDP socket, so the shim replaces the two Lua modules `enet` and `socket`. The game's own code
stays as it is.

**`enet`**

| Call | On the module |
| --- | --- |
| `enet.host_create("*:port", peers, channels)` | Be the server: only the leader's device may. Other devices get `nil` and an error text |
| `enet.host_create()` and `host:connect(address, channels)` | Join as a client. The address is ignored: the room is already chosen. Returns the peer for the leader's seat |
| `host:service(timeout)`, `host:check_events()` | Take the next event from a queue. The timeout must be treated as 0, since waiting would freeze the page |
| Event `connect` | On the leader: one for each other seat that is `here`. On a client: one, for the leader |
| Event `receive` | `message`, with the sender's peer and the ENet channel |
| Event `disconnect` | The seat is `given-up`. Not at `away`: the module may still bring that player back |
| `peer:send(data, channel, "reliable")`, the default | `reliable-ordered` |
| `peer:send(data, channel, "unreliable")` | `newest-wins`; the shim also drops what is older on the same ENet channel |
| `peer:send(data, channel, "unsequenced")` | `newest-wins`, without dropping older ones |
| `host:broadcast(data, channel, flag)` | The same with `to: 'others'` |
| `peer:disconnect()`, `disconnect_later()`, `disconnect_now()`, `reset()` | As a client: `leave()`. As the leader: the shim stops talking to that seat (decision 8) |
| `peer:round_trip_time()` | `clock().roundTripMs` |
| `peer:index()`, `peer:connect_id()`, `peer:state()`, `host:get_peer(i)` | From the seat table; the index is made from the seat |
| `host:flush()`, bandwidth limits, `compress_with_range_coder()`, `peer:timeout()`, `peer:ping()` | Accepted, without effect. The module does this |

**`socket.udp()`** has no connection, so the shim gives every seat an invented address, for example `10.0.0.<seat + 1>`.

| Call | On the module |
| --- | --- |
| `setsockname("*", port)` | Remember the port; packets are sorted by it |
| `setpeername(ip, port)`, then `send`, `receive` | One fixed seat |
| `sendto(data, ip, port)`, `receivefrom()` | The seat of that address, `newest-wins` without dropping older ones |
| Broadcast to find games in the local network | `to: 'others'`. Whoever is in the room is "in the network", so the game's own search finds the leader |
| `settimeout(...)` | Accepted; an empty queue answers `nil, "timeout"` at once |
| `socket.gettime()` | The device's clock |

UDP promises no order and no arrival, so a game that uses it already copes with loss.

Two facts for that ticket. Page and engine talk today through a single control file that is read once a frame
(`packages/sdk/src/shim-emscripten/love/ogm-boot/main.lua:8-22`) and through intercepted `openURL` calls (`guards.lua:60-80`).
Both are too narrow for many packets a frame; the shim needs a queue in each direction. And threads do not run in this
build ([shim-love.md](../../reference/shim-love.md)), so a game that networks in a thread needs a patch at that seam.

### Godot 4: `MultiplayerPeerExtension`

Godot has one seam for this. A class extends `MultiplayerPeerExtension` and is set as `multiplayer.multiplayer_peer`.
`@rpc`, `MultiplayerSpawner` and `MultiplayerSynchronizer` then work without a change in the game.

**Ids and authority.** Godot calls the server peer `1`, and it has authority over every node unless the game says
otherwise. So the leader is `1`, and every other seat is `seat + 2`. Seat 0 would otherwise be 1 on a device that does not
lead.

**Transfer modes**

| Godot | Channel |
| --- | --- |
| `TRANSFER_MODE_RELIABLE` | `reliable-ordered` |
| `TRANSFER_MODE_UNRELIABLE_ORDERED` | `newest-wins`; the shim also drops what is older on the same Godot channel |
| `TRANSFER_MODE_UNRELIABLE` | `newest-wins`, without dropping older ones |

**The key matters here.** One Godot packet can hold one part of the scene and the next packet another part. If they shared a
key, the second would replace the first. So a shim gives packets of the same moment different keys, from a small ring (for
example 32). That keeps the queue short without losing half of the scene. LÖVE's `unreliable` needs the same.

**Channels.** Godot's channel is a number that the game may choose freely. The shim declares three channels to the module,
one for each transfer mode, and puts Godot's number into the packet's first bytes. All reliable Godot channels then share one
order. That is stricter than Godot asks for, and never wrong.

**Method by method**

| Method | On the module |
| --- | --- |
| `_poll()` | Move what the session received into the packet queue, and send `peer_connected` and `peer_disconnected` |
| `_get_available_packet_count()` | Length of the queue |
| `_get_packet(...)`, `_get_packet_script()` | Take the first packet |
| `_get_packet_peer()` | Id of the seat in `message.from` |
| `_get_packet_channel()`, `_get_packet_mode()` | From the first bytes and the module channel of the first packet |
| `_put_packet(...)`, `_put_packet_script(buffer)` | `send()` with the target, mode and channel that were set before. A refusal becomes an `Error` |
| `_set_target_peer(id)` | `0`: `to: 'others'`. `1`: `to: 'leader'`. Another positive id: that seat. Negative: everybody except that id, so one `send()` for each other seat |
| `_set_transfer_mode(mode)`, `_get_transfer_mode()` | Remembered for the next packet |
| `_set_transfer_channel(n)`, `_get_transfer_channel()` | Remembered for the next packet |
| `_get_max_packet_size()` | The channel's `maxBytes`, less the shim's own bytes |
| `_get_unique_id()` | `1` for the leader, else `seat + 2` |
| `_is_server()` | `mySeat === leader` |
| `_is_server_relay_supported()` | `false`. The room already carries messages between any two seats, and each device sees every other as a peer |
| `_get_connection_status()` | `CONNECTING` until a match runs, `CONNECTED` in it, also while the module reconnects, `DISCONNECTED` after `closed` |
| `_disconnect_peer(id, force)` | See decision 8 |
| `_close()` | `leave()` |
| `_set_refuse_new_connections(on)`, `_is_refusing_new_connections()` | Remembered only. The manifest's `lateJoin` decides |

**A change of the leader.** Godot has no built-in hand-over: a peer's id does not change while it is connected, and `1` is
always the server. So a Godot game starts with `end-match`. A game that can hand over does it in its adapter: the shim closes
the old peer, sets a new one in which the new leader is `1`, and gives the game the last snapshot to rebuild its scene.

**Shared steps in Godot** do not use this class. The adapter calls the game's step with the inputs, like `SharedStepsGame`.
Godot's physics is not promised to give the same result on different devices, so this suits games with their own exact rules.

## 4. The test kit

`packages/multiplayer/src/testkit` has two made-up games, a room in memory with its own clock, and lists of checks. A run is
repeatable: the same number gives the same delays and losses. Every game and every shim is meant to run the same lists.

| Made-up game | Way | What it is |
| --- | --- | --- |
| Lantern Path | Shared steps | Players step on a small grid and light lamps that appear by shared random numbers |
| Paper Boats | One leads | Boats steer to buoys. The leader decides who got one |

| Checks | For | Examples |
| --- | --- | --- |
| `sessionChecks` | A room, or a shim in front of one | Reliable messages on a bad line, old positions, pause at one step, same seat, new leader, limits |
| `sharedStepsChecks` | A game with shared steps | Same match everywhere, a saved copy goes on the same way, everybody away at once, a watcher |
| `oneLeadsChecks` | A game where one leads | Everybody sees the leader's match, take-over from a snapshot, a late player |

The bad line has 80 ms there and back, up to 20 ms jitter each way, and 2 % loss. On it, 200 matches of each way were played
in which connections broke and came back at random. None split and none got stuck. A normal test run plays 20 of each.

Writing the kit already settled two rules that the types alone did not show. A device that comes back must not send before
it knows where the match stands, or it splits the match. And a copy must hold the inputs that have arrived for later steps.

The kit's room is **not** the live room, and the small loops that run the two games are **not** the live SDK. They show that
the interface is enough for both ways. Steps 3 and 4 put the real ones behind it and run the same lists.

A test in the package fails when the module names a game or asks which game is running.

## Open decisions

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | May the server lead, instead of a player's device? | **No.** The room does not run game code today, and [the netcode design](../../plans/netcode-platform.md) makes that a rule. The issue leaves it open; it can be added later as another kind of leader |
| 2 | How long do the others wait for a leader who is away? | **5 seconds**, then the next one leads. A player who does not lead keeps the seat for 60 seconds as today |
| 3 | May somebody join a running match with shared steps? | **Only to watch**, as today. Every device would have to agree on the step from which it waits for the newcomer. The next match has the seat |
| 4 | Who becomes the leader? | **The lowest seat that is here**, as today. Choosing the best connection needs measurements first |
| 5 | What replaces what with *newest wins*? | **A key on each message.** Without it, two objects on one channel drop each other's position |
| 6 | Where does the module live? | **A new package**, `packages/multiplayer`, with types only for now. The room, the SDK and the web app then move onto it piece by piece |
| 7 | How does *newest wins* travel? | **Decide after the research** on WebSocket, WebTransport and WebRTC. The interface is the same for all. Over a WebSocket, a new position still waits behind a lost packet |
| 8 | May a leader's game throw a player out? | **Not through the engine's call.** It only ends the talk between the two games. Sending somebody out of a room stays with the room |
| 9 | Is 32 KB a second for each player the right limit? | **Measure first.** Blobs with four seats was estimated at about 48 KB a second down and 16 up, uncompressed. Set one limit for each direction, after compression |
| 10 | Other step rates than 60 a second? | **Declare the rate, allow only 60 at first.** The live room has 60 as a constant |
| 11 | What about manifests of published builds? | **Keep reading `net`** and translate it as in the table above |

## What is not proven

- That the live room and SDK can sit behind this interface without a change that players notice. That is step 3.
- Anything about speed. The kit's clock is not a real network, and its room clock is exact on every device.
- The two engine mappings. No shim was written, and the engine documentation has to be checked.
- That a real game's smoothing and prediction feel good. That is step 4.
