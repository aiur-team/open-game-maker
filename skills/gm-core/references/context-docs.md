# Context docs

Skills are general; what one game, pack or tool has taught us lives in its context doc, so every ticket on it starts
from what the last one learned. Paths in the repository the game lives in unless noted:

| Doc | For |
|---|---|
| `docs/<slug>/CONTEXT.md` | the game: its choices (set, camera, genre), conventions, gotchas; links its decisions and design docs |
| `docs/packs/<pack>.md` (the instance's shared repository; the games repository without one) | a pack or pack set: measured style, sockets, units, rights limits, adapter gaps |
| `docs/tools/<tool>.md` (core repo) | a tool (Blender, a generator, an emulator, a service): setup, flags, failure modes |

1. **Before work:** read the doc for the game, every pack and every tool the ticket touches. The ticket's `Context:`
   line lists them; read any it missed too. A doc that does not exist yet: create it from the template in
   the `docs/packs/README.md` there.
2. **Before the PR:** append to its **Learnings** one dated line per thing that surprised you, failed, or cost a retry,
   with the fix and the ticket or PR. Correct a line that turned out wrong instead of adding a contradiction. Facts that
   every game needs go into a skill or the adapter instead.
3. **Filing a ticket:** its body carries `Context: <doc>, <doc>…` naming every game, pack and tool doc it touches.

Never write one game's or pack's facts into a general skill as if every game shared them.
