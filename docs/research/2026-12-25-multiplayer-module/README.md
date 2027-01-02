# One multiplayer module for all games

Steps 1 and 2 of #4142: what exists, and the interface it should become. First read at main
`bcaa6339`, December 25, 2026; every file and line was checked again at `3b3c00eb`, December 29. Nothing in this document
changes how live rooms behave.

## The short version

**Today** Blobs plays online, and it works. Since December 28 an imported LÖVE game can use the rooms too, through a small
interface of its own. Most of what makes Blobs work was written for every game:
invitations, seats, ready and start, pause for everybody, coming back to the same seat. No rule and no `if` in the room is about Blobs;
its name appears once, in a comment.

**The problem** is that the live path was only ever proven with one kind of game. In a puzzle, little is sent and every
device can work out the whole match by itself. In an action game, positions change all the time and one device has to say
what is true. An older path for that exists, but there the creator always leads, and when the creator leaves, the room ends.
The LÖVE path does not end there, but it leaves the choice of the leader, lost messages and smoothing to each game.

**The plan** is three layers. Each knows only the one below it.

| Layer        | In plain words                                                                        | Example                                             |
| ------------ | ------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Module       | Gets people into a room, keeps their seats, carries messages, pauses, picks who leads | "Seat 2 lost the connection and has 60 seconds"     |
| Engine shim  | Translates the network calls an engine already has                                    | "This LÖVE game wants to send a packet to player 2" |
| Game adapter | Says what is sent, how often and how important it is                                  | "Positions 20 times a second, a hit exactly once"   |

**A game picks one of two ways to play together:**

1. **Shared steps.** Only button presses travel. Every device plays the same match step by step, so everybody waits for the
   slowest. Good for puzzles and board games.
2. **One leads.** One player's device decides what happens and tells the others. They show it smoothly and move their own
   player at once. If the leader leaves, another device goes on from the last picture it got. Good for action games.

**And two kinds of messages:** _reliable, in order_ for things that must not get lost (somebody joined, a hit, an item),
and _newest wins_ for things that are out of date a moment later (positions). An old position is thrown away, never waited
for.

**What a player will notice:** nothing at first. Blobs moves onto the module without a visible change. After that, action
games get smooth movement and a new leader from the module, and every fix helps all games.

**What was decided, and what is still open:** see [Decisions](#decisions). Eight are decided. Five change what players see and
wait for the creator on #4142, each with a recommendation; none blocks the next step.

---

## 1. What exists

_General_ means any game can use it as it is. _One way_ means it is general, but only for shared steps or only for one
leads. _One game_ means it is shaped by one game.

### Contracts and room protocol

| Part                                                       | Where                                                                          | Verdict                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Invitation token: make and check                           | `packages/room-protocol/src/grant.ts`                                          | General                                                                      |
| Sending limits per kind of message                         | `packages/room-protocol/src/rate.ts`, `services/rooms/src/rate-limits.ts:4-36` | General mechanism; the kinds are fixed message names, not channels of a game |
| Checks of input and design messages                        | `packages/room-protocol/src/validate.ts`, `presence.ts`                        | Editor, not multiplayer play                                                 |
| Seat, start, pause, resume and away-vote messages                     | `packages/contracts/src/net.ts:79-89`, `:180-190`, `:225-300`                  | General                                                                      |
| Input, state, checksum, timing and recovery messages       | `packages/contracts/src/net.ts:94-170`                                         | One way: shared steps                                                        |
| Older `input`, `snapshot`, `event` messages                | `services/rooms/src/game-room.ts:403-415`                                      | One way: one leads, with the creator's page as the leader                    |
| Manifest: `net`, `maxPlayers`, `minPlayers`, `lobbyInGame` | `packages/contracts/src/net.ts:36-58`                                          | General, `whenPlayerAway` included, but no channels and no limits of a game's own                       |
| Size and rate limits                                       | `packages/contracts/src/room.ts:18-65`                                         | General mechanism; the numbers fit small states (state 8 KB, 10 a second)    |
| Step rate of 60 a second                                   | `packages/contracts/src/room.ts:68`                                            | General, but a constant and not a declaration                                |
| Transport with the channels `input`, `state`, `event`      | `packages/contracts/src/transport.ts:13`, `:39-47`                             | General. The nearest thing to the target channels                            |

### Rooms service

| Part                                                   | Where                                                                                | Verdict                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Joining, refusals, matching builds                     | `services/rooms/src/game-room.ts:164-213`                                            | General                                                                                             |
| Seat table, teams, who leads ("primary")               | `services/rooms/src/seats.ts:15-30`, `:73-79`                                                  | General. The lowest connected seat leads                                                            |
| Ready, start, common start time, seed                  | `game-room.ts:1006-1054`, `services/rooms/src/epoch.ts:19-48`                         | General                                                                                             |
| The match's step from the clock, frozen in a pause     | `epoch.ts:29-42`                                                                     | General                                                                                             |
| Who gets a message (all, one seat, a team, the leader) | `services/rooms/src/routing.ts:43-98`, `game-room.ts:1125-1146`                      | General. The room never reads the content                                                           |
| The sender's seat is stamped by the room               | `services/rooms/src/messages.ts:4-15`                                                | General                                                                                             |
| Waiting for a lost player, then giving the seat up     | `game-room.ts:622-651`, `:972-995`; times in `services/rooms/src/lifecycle.ts:19-52` | General. Where somebody who is there can vote, no clock gives the seat up (next row)                                                                                             |
| The others vote to go on without a missing player | `services/rooms/src/away-vote.ts:17-98`, `game-room.ts:653-666` | General. From 10 seconds on, and only when everybody who is there wants to |
| A match that goes on while a player is away | `game-room.ts:632`, `:700`; set by `net.whenPlayerAway: 'play-on'` | General. The room then takes no pause from anybody |
| The same place again in the next match                 | `services/rooms/src/kept-seats.ts:18-113`                                            | General, but it asks "shared steps?" (`:25`, `game-room.ts:245`)                                    |
| A new leader when a seat is given up                   | `game-room.ts:998-1004`                                                               | General, but only by seat. Nothing hands a state over                                               |
| Pause for everybody at a common step                   | `game-room.ts:699-959`                                                               | One way: the common stop is for shared steps only, and only while every seat is connected (`:751`); otherwise the clock just stops          |
| No pause in the lobby                                  | `game-room.ts:684-686`                                                               | One way: shared steps only                                                                          |
| A connected player whose game is silent counts as gone | `services/rooms/src/silent-seats.ts`, `game-room.ts:1189`                            | One way: works only where every player always sends                                                 |
| Nobody new during a match                              | `kept-seats.ts:32-34`                                                                | One way: right for shared steps, too strict for one leads                                           |
| When the creator leaves an older room, it ends         | `game-room.ts:333-338`                                                               | One way: a room of protocol 1. In one of protocol 2 the lead goes to another seat instead                                                           |
| A page that comes back first sees only its own seat    | `kept-seats.ts:119-122`, `game-room.ts:564-568`                                      | Close to one game: it exists because a game's lobby sends its choices again when somebody sits down |
| Pause for builds older than the common stop            | `game-room.ts:774-788`                                                               | One game: only already published builds need it. The one place that names Blobs (`:770`)            |
| Editor: design changes, drafts, presence, phases       | `game-room.ts:416-470`                                                               | Not multiplayer play. Stays out of the module                                                       |

### Host and web app

| Part                                                              | Where                                                             | Verdict                                                       |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------- |
| Messages between page and game                                    | `packages/host/src/bridge-inbound.ts:16-47`                       | General: only checks and passes on `net.*`                    |
| Room messages to game messages and back                           | `apps/web/src/net/bridge-forwarding.ts:80-205`                    | General, but a list of names: every new message needs an edit |
| Connecting, coming back, new invitation after a failure           | `apps/web/src/net/room-client.ts:63`, `:325-352`                  | General                                                       |
| A match that ended while the page was away                        | `apps/web/src/net/missed-end.ts`                                  | General                                                       |
| Who paused, who is missing, the vote | `apps/web/src/net/match-pause.ts:6-82` | General. The game hears nothing of the vote |
| Naming the player a match waits for | `apps/web/src/net/match-waiting.ts:10-22` | One way: the game's page reports the seats whose input is late (`net.waiting`) |
| Direct connection between two browsers, with the room as fallback | `apps/web/src/net/transport/`, `apps/web/src/net/index.ts:80-102` | General. Used only where a signalling path is given to it     |

The host package itself has no multiplayer logic. The issue lists it as part of the module; in fact that part lives in the web app.

### SDK

| Part                                                       | Where                                                           | Verdict                                                          |
| ---------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------- |
| `gm.net`: seats, role, start, events, rooms                | `packages/sdk/src/net/index.ts:32-77`, `match-requests.ts`      | General                                                          |
| Choice of the way to play                                  | `packages/sdk/src/net/mode.ts`                                  | General. `rollback` is declared but refused (`index.ts:142-144`) |
| Shared steps: input ahead of time, waiting, pace, recovery | `packages/sdk/src/net/modes/per-seat.ts:45-297`, `foundations/` | One way: shared steps. Nothing in it is about Blobs              |
| Shared steps: catching up between two pieces | `foundations/piece-gap.ts:18-52`, `match-requests.ts:17-23` | One way. General in form, but a game has to say when its gaps are (`gm.net.between`) |
| Checksum and copy of the whole match                       | `foundations/checksum.ts`, `foundations/resync.ts:35-51`        | One way: shared steps                                            |
| Room clock, start gate, seeded random numbers              | `foundations/clock-sync.ts`, `foundations/streams.ts`           | General                                                          |
| Hiding what a player must not see                          | `packages/sdk/src/net/visibility.ts`                            | General idea, built for shared steps only (`index.ts:148-152`)   |
| One leads: snapshots from the leader                       | `packages/sdk/src/net/host.ts:40-50`                            | One way. 20 a second, fixed; the whole state each time           |
| One leads: smoothing                                       | `packages/sdk/src/net/peer.ts:85-133`                           | One way, and it expects a shape: `state.entities[id].p` and `.r` |
| Rooms for an imported LÖVE game | `packages/sdk/src/shim-emscripten/love/online.ts:71-148`, `ogm-boot/online.lua` | General for LÖVE. It carries messages; the game itself decides who leads and what is sent |
| An imported engine keeps the SDK's own ways off | `packages/sdk/src/net/engine-owned.ts:7-23` | General |
| Prediction of one's own player                             | –                                                               | Missing                                                          |
| Hand-over of the state to a new leader                     | –                                                               | Missing                                                          |
| Statistics                                                 | `packages/sdk/src/net/diagnostics.ts`                           | General; names follow shared steps                               |

Smoothing by arrival time (`peer.ts:95`) shows network jitter as uneven movement. Smoothing by the snapshot's step does not.

### What Blobs uses

From its public manifest settings and [the hosting measurements](../2026-12-17-multiplayer-hosting/README.md): four seats,
shared steps, input 3 steps ahead, its own board as state 10 times a second, attacks as events. On top come ready, start,
end, pause, coming back, and its own lobby inside the game (`lobbyInGame`).

**Blobs' own:** what is in a board, what an attack does, the lobby's look and the choices in it, best of three.
**Blobs' own, but in general code:** the two rows marked _one game_ above. Step 3 can move them: the lobby choices belong in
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

| Topic                        | Rule                                                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Seats**                    | A number from 0 that stays the player's own. `empty`, `here`, `away` or `given-up`. The room stamps it on every message                                                                                                                                            |
| **Reliable, in order**       | Everything arrives once and in order. Such messages and events such as "seat 2 is gone" come in one common order                                                                                                                                                   |
| **Newest wins**              | May be lost. Never older after newer, never queued. A `key` says what a message replaces, so two objects do not drop each other. It counts for each receiver                                                                                                       |
| **Leader**                   | The lowest seat that is here. Both ways have one: with shared steps it only gives copies and ends the match                                                                                                                                                        |
| **New leader**               | One leads: after `leaderAwaySeconds`, or at once when the leader leaves on purpose. The new one gets `takeOver(last snapshot)`. Who comes back gets the seat again, not the lead                                                                                   |
| **No hand-over**             | `end-match`: the match ends and every device hears `leader-left`                                                                                                                                                                                                   |
| **Pause**                    | For everybody. The room names a step a moment ahead; all play up to it and none beyond. Going on is announced with a time                                                                                                                                          |
| **Late join**                | `refuse`, `watch` or `play`. Shared steps cannot offer `play` (see decision 3)                                                                                                                                                                                     |
| **Coming back**              | The same seat within `holdSeatSeconds`. A break always costs messages, and a second `start` of the same match says so. With shared steps the device first gets a copy of the match from one that missed nothing; where one leads, the next snapshot has everything |
| **Game open**                | `here` means connected, not loaded. `gameOpen` in the seat table says that the seat's game has opened the match and takes messages. It is false again from a break until the game has opened the match anew                                                        |
| **Newcomers**                | `refuseNewcomers` closes the running match to new people, whatever `lateJoin` says. The leader decides. Who has a seat can still come back                                                                                                                         |
| **After coming back**        | The device is told where the match stands before it may send again. A match that ended meanwhile brings its end                                                                                                                                                    |
| **A device that went wrong** | With shared steps, digests are compared. Who differs from the leader asks for a copy                                                                                                                                                                               |
| **Leaving**                  | On purpose: the seat is given up at once. Its last input is the same on every device                                                                                                                                                                               |
| **Limits**                   | Size and rate for each channel, from the manifest. The rate counts for each receiver, and `others` counts once for each of them. A refused message says why                                                                                                        |
| **Too fast**                 | The module holds a reliable message and sends it in its turn, a second later at most. It refuses only what is beyond one second's worth. A newest-wins message is refused at once                                                                                  |
| **Versions**                 | A different build or module version does not get into the room                                                                                                                                                                                                     |

A game adapter never sees a socket, a retry or a reconnect.

### Old games on the live room

The rules added after the first Godot test, against what live rooms do today. Published builds use none of the new calls.

| Rule                   | Live today                                                                                          | Why old games still work                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Rate for each receiver | One count for all messages of a kind (`rate-limits.ts`)                                             | With the same number, everything allowed today stays allowed. The room can keep today's count for manifests with `net` |
| Held when too fast     | The room drops the message (`game-room.ts`, `allowRate`)                                            | The room does not change. The device waits before it sends, so less is dropped                                         |
| `gameOpen`             | Not known. With shared steps, a game counts as alive from its own first message (`silent-seats.ts`) | A build that never says `gameOpened` counts as open from its first message                                             |
| `refuseNewcomers`      | Shared steps let nobody new into a match; the older way always does (`kept-seats.ts`)               | Nobody asks for it, so the room does what it does today                                                                |
| A break costs messages | True today: coming back is a new join, and nothing is sent again                                    | Nothing changes                                                                                                        |

### What the live room gained since, and step 3 must keep

These came to main after the interface was written. Players can notice each of them, so a move without a visible change
includes them.

| Live today | In the interface |
| --- | --- |
| While somebody who is there can vote, a missing player's seat is not given up by a clock. From 10 seconds on the others can go on without them, once all of them want to (`away-vote.ts`) | `holdSeatSeconds` is a fixed time. For Blobs it may only count while nobody can vote. The vote itself stays between the room and the app; a game sees `away`, then `given-up` |
| A game says when nothing moves, and the match catches up there (`gm.net.between`) | Missing. `SharedStepsGame` needs such a call before step 3 |
| The app names the player whose input is late, also one who is connected (`net.waiting`) | The module runs the steps, so it knows and tells the app. A game needs nothing |
| `net.whenPlayerAway: 'play-on'` | `play.whenPlayerAway`, for one leads. Shared steps always wait |

### From today's names

| Today                                | Target                                                            |
| ------------------------------------ | ----------------------------------------------------------------- |
| `net.authority: 'per-seat'`          | `play.way: 'shared-steps'`                                        |
| `net.authority: 'host'`, or no `net` | `play.way: 'one-leads'`, `whenLeaderLeaves: 'end-match'`          |
| `maxSeats`, `minPlayers`             | `seats.max`, `seats.min`                                          |
| `inputDelayTicks`                    | `play.inputDelaySteps`                                            |
| `seatStateHz`                        | Not needed: with shared steps, state is only a repair             |
| `whenPlayerAway`; absent means `pause` | `play.whenPlayerAway`, always written out |
| `spectators: 'on'`                   | `lateJoin: 'watch'`                                               |
| `capture`, `restore`, `digest`       | `save`, `load`, `digest`                                          |
| `snapshot`, `applySnapshot`          | `snapshot`, `show` with two snapshots and the amount between them |
| `net.event`                          | A `reliable-ordered` channel                                      |
| `net.state`                          | A `newest-wins` channel                                           |
| primary                              | leader                                                            |

Published builds keep their manifests, so the module has to go on reading the old form.

## 3. How an engine's networking maps onto it

A shim for a game with its own network code uses `Session` and the way _one leads_. It adds no rules of a game.

The Godot part was corrected after an implementation ran in the real engine, and what it says about `SceneMultiplayer` was
read in the source of Godot 4.4. The LÖVE part is from knowledge of the engine and **must be checked against the pinned
version** before the shim is built.

### Rules for both engines

- **The server is a seat, not "the leader".** The shim keeps the leader's seat from the match start and sends to that
  number. The room resolves `to: 'leader'` on arrival, so after a change such a packet would reach a device that is not the
  server.
- **A talk with another game lasts as long as its `gameOpen`.** It begins when that turns true and ends when it turns false
  or the seat is given up. A seat that is only `here` may still be loading.
- **A break ends the talk on both sides.** Neither engine can load a copy of the match, and a reliable order with a hole is
  worth nothing. After the next `start` the shim connects anew and says `gameOpened`. So a player gets back into a game that
  lets people join while it runs; any other game has to treat a break as leaving.
- **A refused reliable packet ends the talk too.** Both engines ignore the answer of a send. The module already holds what
  is only too fast, so a refusal means that the order has a hole.
- **Throwing somebody out is a message of the shim** to that device, on its reliable channel. The shim there ends its talk.
  The player keeps the seat (decision 8).
- **Watchers get nothing.** They have no seat, so an engine has no id for them, and it sends to ids. A game that
  brings its own network code must not say `lateJoin: 'watch'` (decision 12).
- **The ring of keys counts for each receiver.** With one count for all, four receivers would share 32 keys and each get
  only 8.

### LÖVE: ENet and UDP

**What exists since December 28:** `love.ogm.online` ([shim-love.md](../../reference/shim-love.md#playing-online)). A game that
is patched to call it gets the room, ready, start and end, and text messages to one seat or to all others. It is a smaller
`Session`, and the module can later sit behind it:

| `love.ogm.online` | `Session` |
| --- | --- |
| `room.seat`, `room.seats` | `mySeat`, and the `seats` that are `here` |
| `room.first` | `leader`. Today it only says who may start and end a match |
| `room.match`, `room.seed` | `match.id`, `match.seed` |
| `room.missed` goes up | A second `start` of the same match, or a queue that was thrown away |
| `room.beats` | `connection` |
| `send(text, seat)` | `send` on one `reliable-ordered` channel: at most 16 KB, 30 a second for all receivers together. Beyond that the room drops it without a word |
| `ready`, `start`, `finish`, `leave` | `setReady`, `requestStart`, `requestEnd`, `leave` |
| Not there | `newest-wins`, `gameOpened`, `refuseNewcomers`, the clock |

**For a game whose code stays as it is,** the shim of step 5 replaces the two Lua modules `enet` and `socket`, because a
browser page cannot open a UDP socket.

**Built on January 2, 2027,** on `love.ogm.online` instead of `Session`, which has no implementation yet
([shim-love.md](../../reference/shim-love.md#a-game-with-network-code-of-its-own)). It differs from the tables below in
four points: packets also travel before a match; a client finds the host by asking the room; every reliable packet has a
number, so a hole is noticed by the shim itself; and unreliable packets arrive in order, because the room still has one
ordered line.

**`enet`**

| Call                                                                                             | On the module                                                                                                                   |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `enet.host_create("*:port", peers, channels)`                                                    | Be the server: only the leader's device may. Other devices get `nil` and an error text                                          |
| `enet.host_create()` and `host:connect(address, channels)`                                       | Join as a client. The address is ignored: the room is already chosen. Returns the peer for the seat that led at the match start |
| `host:service(timeout)`, `host:check_events()`                                                   | Take the next event from a queue. The timeout must be treated as 0, since waiting would freeze the page                         |
| Event `connect`                                                                                  | On the leader: one for each other seat whose `gameOpen` turns true. On a client: one, when the leader's does                    |
| Event `receive`                                                                                  | `message`, with the sender's peer and the ENet channel                                                                          |
| Event `disconnect`                                                                               | `gameOpen` turns false, the seat is `given-up`, the match ends, or the other shim says goodbye                                  |
| `peer:send(data, channel, "reliable")`, the default                                              | `reliable-ordered`                                                                                                              |
| `peer:send(data, channel, "unreliable")`                                                         | `newest-wins`; the shim also drops what is older on the same ENet channel                                                       |
| `peer:send(data, channel, "unsequenced")`                                                        | `newest-wins`, without dropping older ones                                                                                      |
| `host:broadcast(data, channel, flag)`                                                            | The same with `to: 'others'`                                                                                                    |
| `peer:disconnect()`, `disconnect_later()`, `disconnect_now()`, `reset()`                         | As a client: `leave()`. As the leader: the shim's goodbye to that seat (decision 8)                                             |
| `peer:round_trip_time()`                                                                         | `clock().roundTripMs`                                                                                                           |
| `peer:index()`, `peer:connect_id()`, `peer:state()`, `host:get_peer(i)`                          | From the seat table; the index is made from the seat                                                                            |
| `host:flush()`, bandwidth limits, `compress_with_range_coder()`, `peer:timeout()`, `peer:ping()` | Accepted, without effect. The module does this                                                                                  |

**`socket.udp()`** has no connection, so the shim gives every seat an invented address, for example `10.0.0.<seat + 1>`.

| Call                                            | On the module                                                                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `setsockname("*", port)`                        | Remember the port; packets are sorted by it                                                           |
| `setpeername(ip, port)`, then `send`, `receive` | One fixed seat                                                                                        |
| `sendto(data, ip, port)`, `receivefrom()`       | The seat of that address, `newest-wins` without dropping older ones                                   |
| Broadcast to find games in the local network    | `to: 'others'`. Whoever is in the room is "in the network", so the game's own search finds the leader |
| `settimeout(...)`                               | Accepted; an empty queue answers `nil, "timeout"` at once                                             |
| `socket.gettime()`                              | The device's clock                                                                                    |

UDP promises no order and no arrival, so a game that uses it already copes with loss.

Two facts for that ticket. Messages to the game already have a queue: the shim keeps up to 600 and writes them into one file
when the game asks (`online.ts:80-87`, `:128-143`). From the game, each message is one intercepted `openURL` call
(`packages/sdk/src/shim-emscripten/love/ogm-boot/guards.lua:60-80`, `online.lua`), and it carries text without NUL. ENet
packets are bytes, and many a frame, so that direction needs a queue and an encoding. And threads do not run in this
build ([shim-love.md](../../reference/shim-love.md)), so a game that networks in a thread needs a patch at that seam.

### Godot 4: `MultiplayerPeerExtension`

Godot has one seam for this. A class extends `MultiplayerPeerExtension` and is set as `multiplayer.multiplayer_peer`.
`@rpc`, `MultiplayerSpawner` and `MultiplayerSynchronizer` then work without a change in the game.

**Ids and authority.** Godot calls the server peer `1`, and it has authority over every node unless the game says
otherwise. So the leader is `1`, and every other seat is `seat + 2`. Seat 0 would otherwise be 1 on a device that does not
lead. Both are fixed at the match start and stay for the life of the peer, whoever leads later.

**One packet for each player.** `SceneMultiplayer` never sends to "all": it calls `_put_packet` once for each peer. One
property synchronized every frame is 180 packets a second with four players. Counted for the whole channel, that is over any
limit a manifest may set (120). Counted for each receiver, it is 60, and that is how the limit now counts. For the room it is no
more work than one message to `others`, which it also has to pass on once for each player.

Joining the packets of all receivers into one message was the other way. It is worse: everybody would get everybody's
packets, three times the data with four players, and also what the game hides with visibility filters.

The shim still joins what one step brings **for the same receiver and mode** into one message, so the number of nodes and
calls does not matter. It starts a second message when a newest-wins one would pass 1,100 bytes. It sends at the end of the
frame, at most 60 times a second; waiting for the next `_poll()` would cost a frame.

**Transfer modes**

| Godot                              | Channel                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------- |
| `TRANSFER_MODE_RELIABLE`           | `reliable-ordered`                                                         |
| `TRANSFER_MODE_UNRELIABLE_ORDERED` | `newest-wins`; the shim also drops what is older on the same Godot channel |
| `TRANSFER_MODE_UNRELIABLE`         | `newest-wins`, without dropping older ones                                 |

**The key matters here.** One Godot packet can hold one part of the scene and the next packet another part. If they shared a
key, the second would replace the first. So a shim gives messages of the same moment different keys, from a small ring (for
example 32) for each receiver. That keeps the queue short without losing half of the scene. LÖVE's `unreliable` needs the same.

**Channels.** Godot's channel is a number that the game may choose freely. The shim declares three channels to the module,
one for each transfer mode, and puts Godot's number and the length before each packet. All reliable Godot channels then share one
order. That is stricter than Godot asks for, and never wrong.

**Method by method**

| Method                                                              | On the module                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `_poll()`                                                           | Move what the session received into the packet queue, and send `peer_connected` and `peer_disconnected`. A goodbye waits for the next `_poll()` while packets of that player are in the queue: Godot reads them only afterwards and drops those of a peer it no longer knows. A newest-wins packet that arrives after the goodbye is dropped |
| `_get_available_packet_count()`                                     | Length of the queue                                                                                                                                                                                                                                                                                                                          |
| `_get_packet(...)`, `_get_packet_script()`                          | Take the first packet                                                                                                                                                                                                                                                                                                                        |
| `_get_packet_peer()`                                                | Id of the seat in `message.from`                                                                                                                                                                                                                                                                                                             |
| `_get_packet_channel()`, `_get_packet_mode()`                       | From the bytes before the first packet, and its module channel                                                                                                                                                                                                                                                                               |
| `_put_packet(...)`, `_put_packet_script(buffer)`                    | Into the message for the target, mode and channel that were set before. Godot ignores the `Error`, so a refused reliable message ends the peer                                                                                                                                                                                               |
| `_set_target_peer(id)`                                              | `1`: the seat that led at the match start, never `to: 'leader'`. Another positive id: that seat. `0` and negative ids do not come from `SceneMultiplayer`; for code that uses the peer directly they mean `others`, and everybody except that id                                                                                             |
| `_set_transfer_mode(mode)`, `_get_transfer_mode()`                  | Remembered for the next packet                                                                                                                                                                                                                                                                                                               |
| `_set_transfer_channel(n)`, `_get_transfer_channel()`               | Remembered for the next packet                                                                                                                                                                                                                                                                                                               |
| `_get_max_packet_size()`                                            | The channel's `maxBytes`, less the shim's own bytes. Godot's synchronizer does not ask: it makes reliable packets of up to 65,535 bytes. So the shim sets `max_delta_packet_size` to this size, and `max_sync_packet_size` (1,350) so that a message stays under 1,100, both with 32 bytes to spare for Godot's own header                   |
| `_get_unique_id()`                                                  | `1` for the seat that led at the match start, else `seat + 2`                                                                                                                                                                                                                                                                                |
| `_is_server()`                                                      | Whether this is that seat                                                                                                                                                                                                                                                                                                                    |
| `_is_server_relay_supported()`                                      | `false`. The room already carries messages between any two seats, and each device sees every other as a peer                                                                                                                                                                                                                                 |
| `_get_connection_status()`                                          | `CONNECTING` until a match runs and, on a client, until the server's `gameOpen`. `CONNECTED` in it. `DISCONNECTED` for good after `end`, `closed`, `connected: false`, a second `start` (with `waitForCopy` or without) or a goodbye. The next match or `start` gets a new peer                                                              |
| `_disconnect_peer(id, force)`                                       | The shim's goodbye to that seat; its packets are ignored from then on. See decision 8                                                                                                                                                                                                                                                        |
| `_close()`                                                          | `leave()`                                                                                                                                                                                                                                                                                                                                    |
| `_set_refuse_new_connections(on)`, `_is_refusing_new_connections()` | `refuseNewcomers(on)` on the server, and remembered for the second call                                                                                                                                                                                                                                                                      |

**A change of the leader.** Godot has no built-in hand-over: a peer's id does not change while it is connected, and `1` is
always the server. So a Godot game starts with `end-match`. A game that can hand over does it in its adapter: the shim closes
the old peer, sets a new one in which the new leader is `1`, and gives the game the last snapshot to rebuild its scene.

**Shared steps in Godot** do not use this class. The adapter calls the game's step with the inputs, like `SharedStepsGame`.
Godot's physics is not promised to give the same result on different devices, so this suits games with their own exact rules.

## 4. The test kit

`packages/multiplayer/src/testkit` has two made-up games, a room in memory with its own clock, and lists of checks. A run is
repeatable: the same number gives the same delays and losses. Every game and every shim is meant to run the same lists.

| Made-up game | Way          | What it is                                                                        |
| ------------ | ------------ | --------------------------------------------------------------------------------- |
| Lantern Path | Shared steps | Players step on a small grid and light lamps that appear by shared random numbers |
| Paper Boats  | One leads    | Boats steer to buoys. The leader decides who got one                              |

| Checks              | For                               | Examples                                                                                                                                                         |
| ------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessionChecks`     | A room, or a shim in front of one | Reliable messages on a bad line, old positions, pause at one step, same seat, new leader, limits for each receiver, held messages, whose game is open, newcomers |
| `sharedStepsChecks` | A game with shared steps          | Same match everywhere, a saved copy goes on the same way, everybody away at once, a watcher                                                                      |
| `oneLeadsChecks`    | A game where one leads            | Everybody sees the leader's match, take-over from a snapshot, a late player                                                                                      |

The bad line has 80 ms there and back, up to 20 ms jitter each way, and 2 % loss. On it, 200 matches of each way were played
in which connections broke and came back at random. None split and none got stuck. A normal test run plays 20 of each.

Writing the kit already settled two rules that the types alone did not show. A device that comes back must not send before
it knows where the match stands, or it splits the match. And a copy must hold the inputs that have arrived for later steps.

The first Godot test settled more, and each has a check now: the rate and the key count for each receiver, a reliable message
over the rate is held, a seat's game says when it is open, a player's last reliable words come before the news that the
seat is given up, and refusing newcomers really shuts the room.

The kit's room is **not** the live room, and the small loops that run the two games are **not** the live SDK. They show that
the interface is enough for both ways. Steps 3 and 4 put the real ones behind it and run the same lists.

A test in the package fails when the module names a game or asks which game is running.

## Decisions

The numbers are those of the first version of this document.

### Decided

Engineering, decided on December 29, 2026 as recommended.

| # | Question | Decided |
| --- | --- | --- |
| 1 | May the server lead, instead of a player's device? | **No.** The room does not run game code today, and [the netcode design](../../plans/netcode-platform.md) makes that a rule. The issue leaves it open; it can be added later as another kind of leader |
| 4 | Who becomes the leader? | **The lowest seat that is here**, as today. Choosing the best connection needs measurements first |
| 5 | What replaces what with _newest wins_? | **A key on each message.** Without it, two objects on one channel drop each other's position |
| 6 | Where does the module live? | **A new package**, `packages/multiplayer`, with types only for now. The room, the SDK and the web app then move onto it piece by piece |
| 7 | How does _newest wins_ travel? | **Over the room's WebSocket first, then over a direct WebRTC data channel** with the room as fallback, as [the transport research](../2026-12-25-multiplayer-transports/README.md) recommends. Reliable messages stay on the room's path, or they lose their one common order. The interface is the same for all. Over a WebSocket, a new position still waits behind a lost packet |
| 9 | Is 32 KB a second for each player the right limit? | **Measure first.** Blobs with four seats was estimated at about 48 KB a second down and 16 up, uncompressed. Set one limit for each direction, after compression. The rate now counts for each receiver, so only a limit in bytes bounds what a leader sends in total: with an engine that addresses every player, three times one player's share with four seats |
| 10 | Other step rates than 60 a second? | **Declare the rate, allow only 60 at first.** The live room has 60 as a constant. `manifestProblems()` refuses any other |
| 11 | What about manifests of published builds? | **Keep reading `net`** and translate it as in the table above, with today's way of counting the rate |

### Open: they change what players see

Asked on #4142. Until there is an answer, the recommendation is what the interface and the kit do.

| # | Question | Recommendation |
| --- | --- | --- |
| 2 | How long do the others wait for a leader who is away? | **5 seconds**, then the next one leads. For a player who does not lead nothing changes: 60 seconds, or the others' vote. Today the lead also moves only then |
| 3 | May somebody join a running match with shared steps? | **Only to watch**, and only where the manifest allows it, as today. Every device would have to agree on the step from which it waits for the newcomer. The next match has the seat |
| 8 | May a leader's game throw a player out? | **Not out of the room.** The engine's call ends the talk between the two games: the shim tells the other device, whose game then hears that the server is gone. Sending somebody out of a room stays with the room |
| 12 | May somebody watch a game that brings its own network code? | **Not at first.** An engine sends to ids, and a watcher has none. Watching stays for games that fill in `SharedStepsGame` or `OneLeadsGame` |
| 13 | Should the module repair a short break without a loss? | **Not at first; count how often it happens.** Until then a Godot or LÖVE game connects anew after every break. The room would have to keep messages for a missing player. The interface has room for it: such a break would not be reported |

## What is not proven

- That the live room and SDK can sit behind this interface without a change that players notice. That is step 3.
- Anything about speed. The kit's clock is not a real network, and its room clock is exact on every device.
- The two engine mappings. The corrected Godot table has not run in the engine in this form, and the LÖVE one never has.
- That a real game's smoothing and prediction feel good. That is step 4.
