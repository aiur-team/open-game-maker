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

`test/no-game-names.test.ts` fails when this module names a published game or asks which one is running.
