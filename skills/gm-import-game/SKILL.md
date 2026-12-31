---
name: gm-import-game
description: Bring an existing game (a GitHub URL or an author's archive) into OGM, from research to a port that fits the platform - screen, controls, menus, online play, saves, speed, sound, editor. Load it to plan an import, to work on one part of a port, or when an imported game looks small, wrong or slow on a phone or tablet.
---

# Import an existing game

An import is not done when it builds. It is done when it feels made for OGM on each screen and with each input. The work
goes through five stages. Each ends with a check, and every improvement reaches players as soon as it works.

| Stage | What happens | It ends when |
|---|---|---|
| A `research` | One agent finds out how to make the game playable and writes the port plan | the plan answers every question below, and `gm check port` passes |
| B `playable` | One agent per unit of the plan, at the same time | a stranger plays from the title and comes back to a save, in the app, with four inputs; that version is out |
| C `verticals` | A specialist for each vertical, in five lanes at the same time | each vertical is done with evidence, or skipped with a reason |
| D | Not a stage of its own: every finished vertical ships at once | see "Ship each step" |
| E `closing` | One agent that built nothing plays the whole game on every screen size | it finds nothing that a player would report |

**One agent leads.** It owns `port.json` and the plan, hands out work, merges, ships and moves the stage. It asks nobody
which vertical comes next.

## The port record

`port.json` stands beside `gm.manifest.json` (in an overlay: in `ogm/`). Copy the template from
[port-record.md](references/port-record.md) on the first day.

```sh
gm check port
```

It checks the exit of the stage that the record names, and of every stage before it. Exit 1 lists what is missing. A pass
also prints the verticals that are still open, and `gm check` warns of them in every pull request. Change `stage` only
after a pass.

**A game that is already in OGM** starts here too, when it has no record: write the plan's answers from the port as it is,
list its files under one unit `port`, run the exit of stage B again, and go on with stage C. Do not mark a vertical `done`
because somebody worked on it once: run its checks.

## A. Research to playable

1. Bring the source in and settle the rights: [host-import.md](references/host-import.md). Its URL planner knows only a
   Vite package at the root. Every other family (LÖVE, Godot, an archive) goes into an overlay: the author's files stay as
   they are and all of ours is in `ogm/`
   ([how](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/external-game-import.md#overlay-based-forks)).
   The first publish of an overlay has its own steps, from the template to the registration: follow
   [First publish of an overlay game](https://github.com/aiur-team/open-game-maker/blob/main/docs/ops/external-game-release-proof.md#first-publish-of-an-overlay-game),
   and for files that publishing refuses
   [Files that keep a game private](https://github.com/aiur-team/open-game-maker/blob/main/docs/ops/external-game-release-proof.md#files-that-keep-a-game-private).
   The rights review is the same as for a Vite package. No upstream code runs before the rights are approved. Pictures, names and links of a
   private game stay in its own repository.
2. Write the port plan: [port-plan.md](references/port-plan.md) has the questions, where to look for each engine family,
   and the outline. Answer from the source, with file and line. Run the smallest proof for the riskiest answer first:
   does the engine draw its first picture in the app's frame?
3. Cut the work into units. **A file belongs to one unit.** List the files of each in `port.json`.
4. Have the lead check on the first day that everything which has to read the game's repository can: the account that
   opens and merges pull requests, OGM's API and the publishing host. And make the asset list right now: every file with its
   source and its rights (`assets.lock.json`, `gm check assets`). Publishing refuses gaps, and it does so at the very end.
5. Send what OGM itself lacks to core as an issue today, with the plan. Do not wait for the vertical that needs it.

**Exit:** `gm check port` passes at `"stage": "research"`. Set the stage to `playable`.

## B. Playable

Send out one agent for each unit ([how](#turn-the-plan-into-parallel-work)). Change the author's files only through small
numbered patches; everything else is the port's own code. Two patches that touch the same lines belong to one unit.

**Exit, in the app shell.** The game's own page does not count: every fault that our own test page hid was in the app's
frame, its controls or its saves.

1. The four-input check passes on the built game: touch, mouse, keyboard and controller each start and play it. Run
   `gm qa reach <built game dir>` (keyboard, touch), and one journey with `click` steps and one with `pad` steps
   (`gm-qa`, Journeys). `gm qa inputs <built game dir>` plays all four and is
   what the release asks for: declare `start` for it, with `hit:<name>` for a button on a canvas
   ([the input check](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/input-check.md)).
2. One journey goes from the title into real play, saves, opens the play address again (`goto`) and is back where it was:
   `gm qa drive --app https://<app>/play/<slug> --journey qa/journeys/first-play.json --viewport phone --out shots/qa`.
3. Play ten minutes with real input: go through the long dialogs, then hold a direction and walk, not only the menus. At
   least 20 pictures a second. A place that loads says so; no other stop is longer than 2 s.
4. Look at the title and at play in 390x844, 844x390, 1180x820 and 1920x1080. Ugly may stay for stage C. A screen that
   cannot be used may not.

A kind of device that cannot run the game yet does not hold back the others. Write the measured reason under `decisions`
in `port.json`, let the title say it in one sentence, and give it to `performance` as its first job.

Put the pull request under `playable`, set the stage to `verticals`, and ship.

## C. Verticals

[verticals.md](references/verticals.md) has the yes/no table and a section for each vertical. Fill in all eleven in
`port.json` before you send anybody out. Then hand out the lanes. All lanes run at the same time, one agent each; inside a
lane the verticals follow one another, and each ships by itself. `screen` is the first thing after "playable".
The `art` vertical also makes the game's logo and thumbnail with [gm-game-card](../gm-game-card/SKILL.md).

| Lane | Verticals | Why |
|---|---|---|
| 1 | `screen` → `controls` → `menus` → `art` | camera, layout and buttons are the same files in practice: one agent keeps them |
| 2 | `online` | it goes into new files; only its lobby waits for `menus` |
| 3 | `performance` → `sound` | both patch the engine's loop and the loading |
| 4 | `saves` → `updates` | save files, patches and pins |
| 5 | `credits` | text and lists only |
| last | `editor` | it offers the values that the others have settled |

`gm.manifest.json` belongs to nobody. Change only your own keys, take the newest main before you merge, and merge one pull
request at a time. A vertical that needs a file of another lane asks the lead, who gives the change to that lane's owner.

**Exit:** `gm check port` passes at `"stage": "verticals"`. Set the stage to `closing`.

## Ship each step

After each vertical, and after each unit that a player notices:

The specialist:

1. Repeats the four-input check of stage B on the new build. It is red: fix it now, do not ship.
2. Adds one line for players: [gm-release-version](../gm-release-version/SKILL.md). Hands the
   pull request to the lead.

The lead:

3. Merges, then publishes that commit to the people who may see the game: `gm publish <slug> --sha <commit> --checkout
   <checkout>`. Without the release right it hands this to the Executor, with the commit.
4. Opens the published build, plays one minute, and sets the vertical to `done` with that pull request as evidence. The
   record's change goes in with the next pull request, or with one of its own when none follows.

Never hold a finished improvement for another one. Where a build takes over 10 minutes, one build may carry everything
that is merged when it starts; what is not merged yet waits for the next.

Every version stays under Versions in the app and an owner can go back to it. Do that first when a new version is worse,
and look for the cause afterwards. A save made in the new version must still open in the old one, or the release note says
so (`major`).

## E. Closing check

One agent that did none of the work gets the published game, the port plan and [closing.md](references/closing.md). It reads
the record only at the end. What it finds goes back to the owner of the vertical, ships like any other step, and is checked again.

**Exit:** its report is under `closing`, `gm check port` passes at `"stage": "closing"`. Set the stage to `done`.

## Who decides

The agent decides, does it, and notes it in `port.json` with `"for": "agent"`. Only two kinds of question leave the team:

- **Taste** (`creator`): the look, the name, how the game feels. Ask with pictures (`gm-design-review`).
- **The author's rights** (`author`): changing his art, story, rules or credits, showing the game to more people, sending
  him a patch.

Neither stops the work: write under `meanwhile` what the build does until the answer comes. The reversible choice is the
right one. A fault in the original goes on the plan's list for the author. Patch it only when it stops play or loses
progress.

## Turn the plan into parallel work

The record is the queue: a unit or a vertical with `todo` whose lane is free can start. It works the same with either:

- **Subagents:** one agent per unit or lane, each in its own git worktree from fresh main. The lead waits for a report, not for
  chatter.
- **Tickets:** one ticket per item, with `role:import-game`, `role:ui` for `screen` and `menus`,
  `role:controls` for `controls`, `role:multiplayer` for `online`, `role:vfx` for `performance`, `role:audio` for `sound`. An
  item later in a lane is blocked by the one before it.

Give every agent this and no more: the item's id, its section (`verticals.md`) or its unit (the plan), the files it owns,
the commit to start from, how to build, the specialist's part of "Ship each step", and what to hand back: the pull request, the numbers it measured
before and after, what it did not test, and new decisions. Run one heavy job at a time on a machine (a browser with the
game, an engine export).

## Other skills and tools

Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool:
[Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm check port`, `gm games import`,
`gm games import-status`, `gm publish`, `gm qa drive`, `gm qa reach`.
