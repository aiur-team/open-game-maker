# Hand in the plan from outside the studio

`gm new submit` gives the agreed plan to the app, which makes the game, its repository and its tickets. Sign in first
(`gm login`). The game is in the app at once.

```sh
gm new submit plan.json --choices choices.json   # the first time
gm new submit plan.json                          # a revision
```

`choices.json` holds what the New Game form asks. `players` is `single` or `multi`; the rest is short text, and
`undetermined` is allowed for `pov`.

```json
{
  "genre": "puzzle",
  "vibe": "cozy",
  "family": "chunky-low-poly",
  "world": "floating islands",
  "players": "single",
  "pov": "isometric",
  "other": "A helpful fox runs the workshop."
}
```

`plan.json` holds the plan: 1 to 200 tickets, each with a key, what it depends on and what must be true when it is done.
`complexity` goes from 1 to 5.

```json
{
  "revision": 1,
  "title": "Fox Workshop",
  "tagline": "Run a cozy workshop on a floating island.",
  "summary": "Run a cozy workshop on one floating island.",
  "scope": { "included": ["one workshop", "one helper fox"], "excluded": ["combat"] },
  "tickets": [
    {
      "key": "T1",
      "title": "Build the workshop loop",
      "skills": ["gm-core"],
      "dependsOn": [],
      "acceptanceCriteria": ["The player can finish one order."]
    }
  ],
  "complexity": 2,
  "open_questions": [],
  "ideas": ["A second island later."]
}
```

- The command writes a `session_id` into `plan.json`. Keep that file: with it a revision reaches the same game.
- **Revise** by editing the file and adding one to `revision`. Keep the key of a ticket that stays; its ticket is then
  rewritten. A new key becomes a new ticket, and the ticket of a key that is gone is closed.
- **`dependsOn`** holds up to 12 entries. Each is the key of a ticket in this plan, or a ticket that exists already: `#12`
  in the repository of the game's tickets, or `owner/name#12` in another one. The app says of the latter only that the
  step waits for something outside. Anything else is refused by name, and so are tickets that wait for each other.
- **Your tickets are yours.** They carry `worker:external`, so nobody from the studio starts one.
- The tickets can be read by others: write no names, addresses or private words in the plan.
- The app decides the limits, the name and the rights. When it refuses, tell the player its reason, and do not try to go
  round it. `plan_refused` names what to correct; `plan_revision_conflict` means the app holds a newer revision.
