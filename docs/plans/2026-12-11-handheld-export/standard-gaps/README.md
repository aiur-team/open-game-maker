# Per-game gap notes

One note per game in `its-everdred/open-games` (`games/<slug>/`, commit `6ef1ed5`), measured against the
[portable game standard](../portable-game-standard.md). Each note lists what the game already meets, what it needs per
profile, effort (S ≤ 1 day, M 2–4 days, L ≈ 1 week, XL > 2 weeks or a new renderer) and the ticket that carries it in
[standard-build-order.md](../standard-build-order.md). Paths are relative to `games/<slug>/` unless they start with
`packages/` (open-game-maker at `c0961495`).

| Game | deck | handheld-android | handheld-linux | mini | Ticket |
|---|---|---|---|---|---|
| [Blobs VS Blocks](blobs.md) | S | S | M–L | **XL — MVP since D19** (HX-50–HX-58) | PGS-21, HX-50–HX-58 |
| [Goblin Cellar](goblin-cellar.md) | S–M | M | L | XL (deferred) | PGS-22 |
| [Dusk Helm](dusk-helm.md) | S–M | M | L | XL (deferred) | PGS-23 |
| [House of Loki](house-of-loki.md) | S | S | S | S (ROM; later since D25) | PGS-20 |
| [RestoreBound](restorebound.md) | M | M | M | L (later since D25) | PGS-24, PGS-25 |

Byte sizes: no game records asset sizes in `assets.lock.json` and the blobs are not in the repo, so download and memory
figures here are qualitative until `gm verify profile` measures them (PGS-09).
