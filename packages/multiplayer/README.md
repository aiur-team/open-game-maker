# `@ogm/multiplayer`

The interface of the multiplayer module that every game shares, and its test kit. Why it looks like this, and what is
still open: [the research](../../docs/research/2026-12-25-multiplayer-module/README.md).

**Nothing uses it yet.** The live room is still `services/rooms`, and the game API is still `gm.net`.

| Part                                                 | What it is                                                 |
| ---------------------------------------------------- | ---------------------------------------------------------- |
| `src/session.ts`                                     | One device in one room. An engine shim translates it       |
| `src/play.ts`                                        | `SharedStepsGame` and `OneLeadsGame`: what a game fills in |
| `src/manifest.ts`, `src/channels.ts`, `src/seats.ts` | What a game declares, messages, seats                      |
| `src/testkit`                                        | A room in memory, two made-up games, and the checks        |

Run the checks on your own game or room:

```ts
import { memoryLab, sessionChecks, sharedStepsChecks } from '@ogm/multiplayer/testkit';

for (const { name, run } of sharedStepsChecks({ manifest, game }, memoryLab)) it(name, run); // a game
for (const { name, run } of sessionChecks(myLab)) it(name, run); // a room, or a shim in front of one
```

The bad-network lab: `networkChecks` puts a phone to sleep, moves a player from wifi to mobile data and restarts the
server, and is part of the checks of both kinds of game. `test/soak.test.ts` plays whole matches with all of it at random
except the restart: 20 of each kind in every test run, 200 with `OGM_LAB_MATCHES=200`, as CI does when this package changes.
The phone, the network and the server are simulated, so a real one still has to be tried by hand.

`test/no-game-names.test.ts` fails when this module names a published game or asks which one is running.
