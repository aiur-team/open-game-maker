# `gm command`

Raise a creator Command, then copy the printed `emit_event` call into the agent tool:

```text
gm command request --job <id> --question "Keep this look?" --choice-kind confirmation --option yes=Keep --option no=Revise --recommend yes \
  --media yes=<preview-id> --media no=<preview-id>
gm command request --job <id> --question "Keep this look?" --choice-kind confirmation --option yes=Keep --option no=Revise \
  --preview yes=shots/look.png --preview no=shots/look.png \
  --playable 'yes=scenario=style&look=chunky' --playable 'no=scenario=style&look=chunky'
gm command request --job <id> --question "Which fall speed?" --choice-kind gameplay --option slow=Slow --option fast=Fast \
  --preview slow=shots/slow.png --preview fast=shots/fast.png --play-link https://example.test/play/demo?scenario=sandbox \
  --playable 'slow=scenario=sandbox&speed=slow' --playable 'fast=scenario=sandbox&speed=fast' --seconds fast=6
gm command wait <command-id> --timeout 600
```

`request` writes `.gm/outbox/command.jsonl`. `wait` reads `.gm/inbox/commands/<id>.json` and prints the picked option id, or
the creator's words when they picked none of the options, then any words of their review; it exits 3 on timeout
and 4 when the Command is moot. The server first writes a `stored` receipt there, or `refused` with a reason; `wait`
exits 1 with that reason, and exits 1 when a question in the outbox has no receipt after 30 seconds (no server reads it). Every `gm command request` Command is raised blocking; `gm decide` raises picks
non-blocking unless `--blocking` marks a question the ticket cannot proceed without.
Every option must carry image, audio or video media; incomplete review cards are rejected.
For audio, pass `--audio <option>=<workspace-file>` for each choice; the file is decoded and copied into the current
ticket's review directory before the Command is emitted. A playable choice also needs a PNG preview via `--preview` or
a chat attachment via `--media`, so it can be displayed wherever the Command is read.
The command accepts up to 12 options. Media picks need at least eight and an attached preview for each; offer about ten. Use
`--choice-kind confirmation` for a two-option confirmation sharing one preview, or `--choice-kind gameplay`
for gameplay-feel choices. Use `--choice-kind verdict` for `approved`, `needs_work`, and `kill` on one shared preview.

A gameplay-feel question (speed, a chain's pause, controls) gives each option a `--playable <id>=<scenario query>`: the
review deck plays the game's build (`--branch`, default `main`) with that query for `--seconds` (default 8), after an
optional `--lead-in <id>=<move>`, then asks for a verdict. The question is one line of at most 120 characters, and
neither it nor a label may contain a link.

Without a build job (no `--job`, `GM_JOB` or `.gm/context/job.json`: a host checkout or an aiur workspace of an
existing game), `request` writes no outbox line and `--media` is refused. Each option's slice rides in the printed
call's `context` as a `gm-playable` marker, so once the call is made the Command shows in that game's review deck as
playable cards. `wait` does not apply; the answer arrives through aiur. A ticket that has a build job lists its Commands
from the job, so raise a job's Command from its build workspace. `gm decide` takes the same path, and its `--topic` titles the card.

A request raised outside a game's own repository belongs to no game, so its `--playable` slices need `--game <slug>`. The
card plays that game for whoever may open it; for anyone else the choices keep their pictures and have no Play. Signed in
(`gm login`), an unknown slug is refused.

`--key <game>/<topic>` (on `request` and `gm decide`) names the Command for tickets parked with `gm build park --on <key>`:
they are released, with the answer written in, as soon as it is answered.

For `--choice-kind gameplay`, `rules`, `feel`, or `controls`, provide `--play-link` with the HTTPS URL of the published build and for gameplay choices, `--playable` for each option. Ship the recommended choice first if there is no playable build yet.
