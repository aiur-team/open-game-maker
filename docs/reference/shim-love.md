# LÖVE 11.5 preset

The LÖVE preset packages a pinned game directory for the shared Emscripten prebuilt runtime. The original game files are
not edited. The core supplies the single-threaded compat build of `Davidobot/love.js` at
`c4f04e185033a7c9fbefa9be3bec88c41a90421b`; its original glue and WebAssembly SHA-256 hashes are respectively
`86a993add89e4b62af875995ad954f39a23725f3f48553a1618b520738b228a0` and
`8e955d3ca1db20c2c3509313c0093cf81826fc391f509194f85562ac57c601fa`. Staging verifies these bytes before applying
patches. The unmodified glue is stored as gzip; its hash above is for the decompressed bytes. The upstream MIT licence
is beside the vendored runtime.

## Stage and boot

Run `stageLove(config, pins)` from the game repository root, using `@gm/sdk/shim-emscripten/love`. `LoveConfigV1`
contains the game revision and relative `gameDir`, a portable `identity`, declared `saveFiles`, action-to-key `keys`,
optional `textInput` settings, `canvasId`, `viewport`, `mount`, and `publicDir`. `pins.upstreamVersion` must be the
game revision; `pins.inputs` must name and hash every regular file below `gameDir`. Symlinks, extra or missing files,
reserved boot names, overlapping input/output directories, and archives above the prebuilt payload limit are rejected.
The optional `saveCompatibility` identifies the save format independently of the source revision; it defaults to the
game identity. Change it only when old saves are incompatible.

```ts
import { stageLove } from '@gm/sdk/shim-emscripten/love';

const staged = await stageLove(loveConfig, gamePins);
// Store staged.config with the game build and record staged.outputs as its output inventory.
```

The generated `game.love` uses sorted names, stored ZIP entries and a fixed timestamp. Its root `main.lua` and
`conf.lua` are the preset's boot files. The originals are copied as `game-main.lua` and `game-conf.lua`; a game that
already uses either name or the `ogm-boot` directory is rejected. The source directory is left untouched. The preset
overrides `t.version` to `11.5` and `t.identity` to the configured identity, mapping saves to
`/home/web_user/love/<identity>`. Later calls to `love.filesystem.setIdentity` keep that configured identity so saves
remain in the host-backed directory. Only `saveFiles` are included in host-backed saves. An empty `saveFiles` array
disables the save bridge.

In the game entry, load the staged config and boot it with the same manifest and optional text-input settings:

```ts
import { bootLoveGame } from '@gm/sdk/shim-emscripten/love/runtime';

const runtime = await bootLoveGame({ config: stagedConfig, manifest, build: 'draft', textInput: loveConfig.textInput });
```

## Keys, touch and typing

`keys` names the engine key each action presses. A button presses one key. A stick names four and presses two of them
on a diagonal:

```ts
const arrow = (name: string, keyCode: number) => ({ code: name, key: name, keyCode });

keys: {
  move: {
    up: arrow('ArrowUp', 38),
    down: arrow('ArrowDown', 40),
    left: arrow('ArrowLeft', 37),
    right: arrow('ArrowRight', 39),
  },
  confirm: { code: 'Enter', key: 'Enter', keyCode: 13 },
  back: { code: 'Escape', key: 'Escape', keyCode: 27 },
},
```

The manifest's `controlBindings` give the player's keyboard defaults, naming a stick's directions `move.up`,
`move.down`, `move.left` and `move.right`. The physical Escape always opens the host's pause and never reaches the
game, so a game whose Back is Escape needs a host button for it, and another key in `controlBindings`.

A control set gives a controller only its own buttons. Name the other keys a controller player needs there in the set's
`padButtons`, for example a yes key whose button phone players tap in the game itself.

`inputs.externalGamepadMappings` maps a controller by set instead, the stick included. Once it is there, a controller
gets only what it maps, so every control set needs an entry; `gm check controls` names a set without one. `none` is
not a declared set, so the check cannot see it: give it an entry too if the game switches to it.

### Other controls on a phone held sideways

Sideways there is no room under the picture, so a screen may need another set than upright. Declare both, and name the
second one in the first one's `landscape`:

```json
"controls": {
  "gameplay": { "layout": "stick", "stick": "move", "buttons": [...], "landscape": "gameplay-low" },
  "gameplay-low": { "layout": "dpad", "stick": "move", "buttons": [...] }
}
```

The game goes on calling `love.ogm.controls('gameplay')`. The host draws `gameplay-low` instead while the area of the
controls is wider than tall, also on a tablet or a computer, and changes them by itself as the phone is turned. What was
held on the changed controls is let go. The game needs no code for it and is not told.

- `gameplay-low` is a whole set: a control that it leaves out is not on the screen. Leave out only what a player can do
  without there. Every action needs a control upright, or another way in `inputs.shortcuts`.
- The game never asks for `gameplay-low` itself, and it names no `landscape` of its own. Never name `gameplay` or `menu`
  there, which are asked for by name. Any set without a `pointer` may have a `landscape`, a menu too. Keep the same
  actions for confirm and back there.
- A controller has the buttons of `gameplay` either way, so `gameplay-low` needs no entry in `externalGamepadMappings`,
  and its `padButtons` do nothing.
- A set with a `pointer` has no `landscape` and is never named as one. `touchEvents` may differ.
- An older host ignores `landscape` and draws `gameplay` both ways.

`gm check controls` names a `landscape` that the host cannot use.

### Touches

Set `touchEvents: true` on a control set to pass touch contacts to the game, so SDL observes taps, drags and two-finger
pinch and twist. The host batches the contacts to stay under the bridge's rate limit and keeps each contact's ID and
position:

- A pointer set forwards the whole game area. It also needs the five distinct pointer action IDs and their matching
  action kinds. Mouse and gamepad pointer controls still use the shared DOM pointer sink.
- Any other set forwards the contacts beside its controls, so one finger can hold the stick while others touch the
  game. A short tap on the stick's area that does not steer goes to the game too, because the game's own buttons may
  lie there. A mouse reaches the canvas directly, unless the game also has a pointer set: while such a game runs, the
  canvas takes its mouse and touches from the host alone.

The host must advertise `host.pointerControls.v1` and `host.pointerTouch.v1`, and `host.touchSurface.v1` for a set
without a pointer. An older host fails before gameplay with a message instead of dropping touches.

A physical keyboard types on the focused canvas, so `love.textinput` works as on a desktop. Between
`love.keyboard.setTextInput(true)` and `setTextInput(false)`, the typed keys, Return and Backspace do not also press the
actions bound to them. Ctrl, Alt and Meta combinations are never typed. An IME and pasted text are not supported on a
physical keyboard.

With `textInput`, `setTextInput(true)` on a touchscreen or with a controller opens the host's own text entry: the phone's
keyboard, or letters to pick. Its answer replaces what the field held and ends with Return; after a cancel the field stays
as it was. A game with several fields passes a function to `bootLoveGame` that answers by the field's rectangle. A field
without an answer, and every field on a host without a text entry, keeps the input in the frame described below.

## Playing online

A game may take part in OGM's rooms. Its manifest then says so; `whenPlayerAway: 'play-on'` means that a match goes on
while a player is in the menu, away or gone, because the game itself replaces him:

```json
"net": { "authority": "host", "maxSeats": 4, "whenPlayerAway": "play-on" },
"maxPlayers": 4,
"lobbyInGame": true
```

The app has the invitation, the friends list and the room. The game gets `love.ogm.online`:

| Lua | What it does |
| --- | --- |
| `online.receive()` | Call it once in each `love.update`. Refreshes `online.room` and returns the new messages, `{ from = seat, text = text }` |
| `online.room` | `nil` outside a room, else `seat` (this player's), `seats` (who is connected: `seat`, `name`), `first` (whose request starts a match), `match`, `seed`, `missed`, `beats` |
| `online.send(text, seat)` | To one seat, or without it to everybody else. UTF-8 text without NUL, at most 16 KB, and 30 messages a second. The room drops more than that, so join what one moment brings |
| `online.ready(true)`, `online.start()`, `online.finish()` | A match begins once everybody is ready and `first` asks for it; `first` ends it |
| `online.invite()` | Opens the page of OGM's menu with Invite and Join: for a button on the title, while `online.room` is nil |
| `online.leave()` | Leaves the room |

Messages of one player arrive in order. Some can be lost: while a connection is broken, over the limit, or on their way
when a match begins or ends. `missed` goes up when this device comes back into the match it was in, and when its page was
hidden for so long that messages were thrown away. The other losses are not reported. So a game repeats what the lobby
needs, numbers its messages if it sends only changes, and asks for a whole copy when one is missing. A player whose page is
hidden stays connected, but his game sends nothing. `beats` goes
up once a second during a match while this player's own connection is alive. The room stamps `from`; what the text says is not
checked by anybody, so the game checks it. Nothing decides who leads: that is the game's own rule.

### A game with network code of its own

A browser has no UDP. A game that uses `enet` or `socket.udp` therefore gets versions of them that carry its packets
through the room, and its code stays as it is. The rest of LuaSocket is the engine's own. The manifest needs the same
`net` as above.

- **Who hosts.** Only the room's first player can: `enet.host_create('*:port')` answers `nil` and an error on the other
  devices. Clients find the host whatever address they connect to, except another player's `10.0.0.N`. A game can also find it by a UDP broadcast, as in a
  local network. The players have the invented addresses `10.0.0.1` to `10.0.0.9`.
- **The match.** Nothing here starts one. Packets travel in the room before a match as well as in one, and friends can
  join only before. A game that wants a match calls `love.ogm.online.ready` and `start` **before** it connects, because
  the start and the end of a match disconnect everybody.
- **Reliable packets** arrive whole and in order, or the peer gets `disconnect`. That also happens when a player's
  connection breaks, so a game that lets nobody join while it runs must treat a break as leaving.
- **Speed.** The packets of a moment share one message, at most 27 a second and about 12 KB each. So a game that sends in
  every frame waits up to 37 ms longer than the connection takes. Unreliable packets that waited over 0.25 s are dropped.
- **Nobody waits.** `host:service(1000)` and `socket:settimeout(5)` answer at once, because waiting would freeze the
  page. A loop that runs until an event comes never ends: patch it to ask once in each update. Code in `love.thread` does
  not run.
- **Not secret.** When several players get packets at the same moment, each device receives all of them and picks out its
  own.
- **Alone.** A server and a client on one device reach each other without a room.
- TCP, `socket.http` and bandwidth limits do nothing.

## Runtime patches and guards

Patches use unique exact anchors and staging fails if an anchor is absent or repeated:

- Expose `FS` for the existing prebuilt payload and save bridge. Remove the upstream IDBFS mount, startup sync and
  `beforeunload` sync: the host owns persistence and restores the declared files before main.
- Replace `_emscripten_run_script`'s `eval` with a no-op and remove the version-mismatch alert, keeping dynamic script
  execution and modal alerts out of the frame.
- Set `SDL_EMSCRIPTEN_KEYBOARD_ELEMENT` to the private prebuilt keyboard target and resolve that name to it, because the
  target is not in the document. The prebuilt profile masks physical gamepads and their connection events while the
  game runs. Host action edges are sent to the private target.
- Return false from the SDL fullscreen capability check. The app host owns fullscreen and denies it inside the game
  frame to keep its controls accessible. WebKit emits a permission-policy error even when SDL only reads the denied
  fullscreen capability properties.
- Resolve upstream's hard-coded `#canvas` event target to the configured canvas. When a pointer set is active, ignore
  trusted native mouse and touch events there and deliver the host's synthetic pointer and touch events instead.
- Expose lifecycle hooks that run the Lua boot layer's control step. Pause calls `love.focus(false)` before stopping the
  loop; resume resets `love.timer` and calls `love.focus(true)` before restarting it; disposal calls `love.quit` and
  removes the runtime's event listeners.
- Replace the upstream `window.open` call with an in-frame request event. The preset forwards HTTP(S) URLs and text-input
  activation and rectangle requests over the validated host bridge. `GameFrameOptions.onExternalRequest` lets the
  embedding host decide how to present them; without a handler no navigation is opened. In coarse-pointer game
  frames, `love.keyboard.setTextInput(true, x, y, width, height)` also focuses a visually hidden native input low in
  the frame to summon the device keyboard. The game draws its own prompt and typed text. Committed text, Return and
  Backspace flow to SDL through the private synthetic keyboard target. Disabling text input, pausing or disposing
  removes the input. While the touch input is active, layouts that forward touches temporarily yield the game area so a
  trusted tap can focus the input on mobile browsers. The latest requested control layout is restored afterwards.
  Owned-data frames do not forward the host requests.
- Return only Emscripten's `GL.lastError` from `_emscripten_glGetError` without calling `GLctx.getError()`, and cache
  only `GL_FRAMEBUFFER_COMPLETE` (`36053`) in `_emscripten_glCheckFramebufferStatus` per combination of tracked 2D
  texture and renderbuffer formats (falling back to `GLctx.checkFramebufferStatus` whenever any attachment is unknown or
  unsupported).
- Web Audio constructors are captured by the existing prebuilt audio controller, which applies host volume, mute and
  pause policies. No additional audio implementation is installed by this preset. Sound starts with the first tap, click
  or key press in the game frame. A press the host passes on (its buttons, its touch layer, a controller) starts it too
  when the browser agrees: the player has tapped the page around the frame, and that page allows it `autoplay`. The
  press itself can be that tap, and then the sound starts when the finger lifts.

The Lua boot layer makes missing `love.filesystem.read` and `load` calls return `nil` and an error message, uses a
pure-Lua polygon triangulator that returns an empty list for degenerate or untriangulable input, and substitutes a
single-thread `love.thread` stub. Stub threads never run; channels are local queues, and `demand` and `supply` do not
block. This prevents crashes but does not emulate threaded work. Games depending on background workers need an
adapter or a threaded runtime.

The sandboxed Chromium test builds its own small game and checks the guards, real frame startup, host key delivery,
native input isolation, two touch contacts, host requests and pause/resume/disposal. A second one plays another small
game in the real host frame: stick, Back, touches beside the stick, typing and pause. They use no upstream game assets.
