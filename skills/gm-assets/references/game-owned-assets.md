# Game-owned assets

Keep library pack files on the host and reference them from the lock. Small game-owned generated or upstream files may be vendored when their rights permit free redistribution. Record their paths, sha256, rights and provenance in `assets.lock.json`, with `derived_from` for derivatives. Use `gm assets vendor` for a qualifying locked game-owned file. The limit is 25 MiB per file and 64 MiB per game.

On the host, builds and publishes check vendored files against the whole library and source rights against current cards, requiring complete extractions only for the packs the game ships. For offline builds, `gm assets inventory` writes an optional `assets.inventory.json`; once committed, it must match the host and be refreshed when the library or source rights change. See the [asset policy](https://github.com/its-everdred/open-game-maker/blob/main/docs/reference/game-assets-in-repo.md) for where private, proprietary and heavy assets belong.
