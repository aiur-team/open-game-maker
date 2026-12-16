# Game-owned assets

Keep library pack files on the host and reference them from the lock. Small game-owned generated or upstream files may be vendored when their rights permit free redistribution. Record their paths, sha256, rights and provenance in `assets.lock.json`, with `derived_from` for derivatives. Use `gm assets vendor` for a qualifying locked game-owned file. The limit is 25 MiB per file and 64 MiB per game.

Run `gm assets inventory` on the host and commit `assets.inventory.json` with the game; refresh it when the library or source rights change. Offline builds use the committed inventory, and publishing verifies it against the complete host library. See the [asset policy](https://github.com/its-everdred/open-game-maker/blob/main/docs/reference/game-assets-in-repo.md) for where private, proprietary and heavy assets belong.
