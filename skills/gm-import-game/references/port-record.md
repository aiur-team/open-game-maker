# The port record

`port.json`, beside `gm.manifest.json`. This one is at the end of stage B, with one vertical already done and one
skipped. For a new port keep the keys, set `stage` to `research`, empty `units`, `playable` and `decisions`, and set every
vertical to `{ "state": "todo" }`.

```json
{
  "schemaVersion": 1,
  "stage": "playable",
  "plan": "docs/port-plan.md",
  "units": [
    { "id": "boot", "files": ["src", "vite.config.ts"], "state": "done", "owner": "agent-1", "evidence": ["#2"] },
    { "id": "input", "files": ["port/keys.lua"], "state": "done", "owner": "agent-2", "evidence": ["#3"] }
  ],
  "playable": ["#5"],
  "verticals": {
    "screen": { "state": "todo" },
    "controls": { "state": "todo" },
    "menus": { "state": "todo" },
    "art": { "state": "todo" },
    "online": { "state": "skipped", "reason": "One player explores alone, and the world has no place for a second." },
    "saves": { "state": "done", "owner": "agent-4", "evidence": ["#8"] },
    "performance": { "state": "todo" },
    "sound": { "state": "todo" },
    "editor": { "state": "todo" },
    "credits": { "state": "todo" },
    "updates": { "state": "todo" }
  },
  "closing": [],
  "decisions": [
    { "question": "Upright, the map moves below the picture", "for": "agent", "answer": "Yes: it covered the player" },
    { "question": "May we redraw the title for a phone?", "for": "author", "meanwhile": "His title, cropped at the sides" }
  ]
}
```

- `stage`: `research`, `playable`, `verticals`, `closing` or `done`.
- `files`: paths from the folder of `port.json`; a folder stands for everything in it. No two units may share one.
- `evidence`, `playable`, `closing`: pull requests (`#12` or `owner/repo#12`) or files kept with the game, such as
  `docs/port-checks/screen.md`. Pictures go into the pull request, because publishing refuses pictures of the game in the
  repository. A file has to be in the game's folder; the record and the plan are no evidence.
- `state`: `todo`, `doing`, `done`; a vertical may also be `skipped`. `done` needs an `owner` and `evidence`, `skipped`
  a `reason` about this game. "No time" and "later" are no reasons: leave the vertical `todo`.
- `screen`, `controls`, `menus`, `performance` and `credits` cannot be skipped.
- `decisions`: `for` is `agent`, `creator` or `author`. Without an `answer` it is open and needs `meanwhile`.

Ids of units are unique. Only the lead edits the file, so that two agents never overwrite each other's lines.
