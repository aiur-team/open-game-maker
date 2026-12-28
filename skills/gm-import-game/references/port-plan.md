# The port plan

One page of answers and one table of units, in `docs/port-plan.md` beside `port.json`. Every answer names its file and
line, or the command that showed it. "Unknown" is an answer when it says what would settle it. A reader who never saw the
source has to be able to start on a unit.

## How the game runs in a browser

| The source has | Family | Read |
|---|---|---|
| `package.json` and a web build | browser game with its own loop | [shim-jsloop](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/shim-jsloop.md), [adapter guide](../../gm-input/references/external-game-adapter.md) |
| `main.lua`, `conf.lua` | LÖVE | [shim-love](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/shim-love.md) |
| C or C++ with SDL, or an Emscripten build | Emscripten | [shim-emscripten](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/shim-emscripten.md) |
| `project.godot` | Godot 4: its web export with an OGM add-on that lives outside core ([#4186](https://github.com/aiur-team/open-game-maker/issues/4186)); ask the Executor for access | [shim-standard](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/shim-standard.md) |
| anything else | none yet | shim-standard, and [the families compared](https://github.com/aiur-team/open-game-maker/blob/main/docs/research/2026-12-10-external-games-integration-families.md) |

A family without a shim is core work first: file it, and prove the first picture before planning anything else.

## Questions

1. **Blockers.** What does the engine or the code use that a browser frame lacks? Look for threads, sockets, native
   libraries, files outside the game, LuaJIT (`ffi`, `bit`, `goto`), a loop that never returns, `eval`, web pages opened
   by the game, a headset or Steam. For each thread: what does the original do on it, and who does that work here? In the
   page's only thread it stops the picture, for seconds at a time, and only where the player gets to that place.
2. **Rights.** Who made the code, art, music and fonts, and what may we do? Quote the terms. Who may see the port?
3. **Source.** A repository with history, or archives? For archives write down each name, its SHA-256 and the order.
4. **Input.** Every action, with its key, mouse and pad button. What reads the device directly? Which screens answer to
   which input? Where does the player type?
5. **Screens.** Every screen, how to reach it, and what it needs from the player. This list is the test plan of stage E.
6. **Picture.** The size it is drawn at, who scales it, what is placed by fixed numbers, how tall the player's figure is,
   where the camera is set.
7. **Saves.** Which files, how large, when they are written, when the game refuses to save, and whether it tells the
   player.
8. **Sound.** Formats, how many at once, who sets the volume, what plays before the first tap.
9. **Players.** How many, on one device or over a network? Every place that sends or receives. Who decides what happens?
10. **Weight.** Size of the build, packed and unpacked; the largest ten files; memory at the title, in play and in the
    heaviest place; the time to the title and into play. Limits: a build at most 256 MiB packed, 512 MiB unpacked and
    20,000 files; one file at most 128 MiB; all save files together at most 4 MiB.
11. **Loading while playing.** What does the game load, build or look up when the player goes somewhere new? Name the
    places. This is where ports freeze.
12. **Building it.** The commands, the tools with versions, the time, the memory. Can two agents build at once?
13. **Faults of the original.** What is already wrong on a desktop? Play it there first, or read for it, so that nobody
    blames the port.

## Outline

```markdown
# Port plan: <game>
Engine and version. Source: <pin>. Who may see it.
## Answers
1. Blockers: …
## Screens
| Screen | How to reach it | The player needs |
## Units
| Unit | Files it owns | What it delivers | How we know |
## Missing in OGM
<issue> what it blocks
## Verticals
| Vertical | Yes or skipped, why | First thing to look at |
## Faults of the original, for the author
```

Usual units: `boot` (build, first picture, pause), `input` (keys, control sets, pointer), `screen` (size and scale),
`saves`, `sound`, `blockers` (one unit for each patch that stands alone). Four to six are enough. The lead checks that they
do not share files, and merges them in the order of the table. A file that everybody needs, such as the one that hooks the
port into the game, belongs to `boot`: the others bring a file of their own, and `boot` adds the line that loads it.
