# Game Maker command cheat sheet

- `gm assets search|facets|info` finds and inspects candidate cards.
- `gm assets sheet` shows options; `gm assets use|register|variant|list|unused|why` records them; `gm assets validate` checks glTF. Lock named assets. Keep packs on the host and skip Atlas. Follow [gm-assets](../../gm-assets/SKILL.md) to vendor game-owned files.
- `gm-map-inspiration` owns agent-only map choice; `gm maps search|info` supplies layout facts and graphs; `gm maps check` checks a derived layout. Edit a shared scene with `gm scene pull <game> <scene>`, change `doc` in the copy it writes under `.gm/scenes/`, then `gm scene push`; a refused push lists what the creator owns: pull again and build around it.
- `gm check`, `gm test`, and `gm run` are the definition-of-done gates; `gm shot` captures evidence; `gm perf` checks frame and resource budgets.
- `gm docs pattern` retrieves a mechanic card without loading a whole reference game; `gm chat post` sends the current still or clip to the build chat.
- `gm decide` asks; `gm command wait` waits, or park on it; a `gm-decision-answer` comment answers. `gm ask` queues words. `gm changes` summarizes the game-repo diff; `gm context [ticket]` lists approved work to build on.
- `gm preview [--ticket <number>] [--branch <id>]` builds this workspace for creator review. It preserves the live release, returns the verdict to the ticket, and defaults to game branch `main`. `gm publish` (host operator) builds and ships registered games from remote `main`; signed in on any other machine it builds here, uploads the finished files for the app's checks and releases them with `--build <id>`. `gm versions` and `gm rollback` show and restore what players get.
- `ops/bin/ogm-dns list|plan|apply` changes the domain's DNS, on Kevin's request only: [dns.md](dns.md).
