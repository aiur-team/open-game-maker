# Game assets in repositories

[D-ASSETS-REFERENCE](../plans/ogm-v1-build/decisions.md#d-assets-reference--game-repos-reference-the-instance-asset-library-kevin-2026-11-02-0805) keeps the instance's multi-terabyte asset library on the host. Its 2026-12-15 amendment permits small, compact game-owned assets in any game's repository when their rights permit it. Ownership and rights still determine where the bytes belong:

| Asset | Where it belongs | Example |
| --- | --- | --- |
| Small game-owned asset | In the game repo, recorded as `vendored` with a hash, licence and provenance | A generated character sheet, or a freely redistributable image shipped by the game's upstream |
| Instance library pack asset | On the host, referenced as `library`; never copy the pack bytes into the game repo | A tree model from an installed asset pack |
| Heavy game-owned asset | In the host blob store, referenced by hash as `blob` | A large music file created for the game |
| Private or proprietary data | In the host blob store when permitted for the instance, or in [player-owned storage](owned-game-data.md) | A private game-specific file, or a player's legally acquired game data |

Rights take priority over size: a small private file or a small library asset does not become a repo asset. An upstream asset belongs in the repo only if its rights permit the repository's intended distribution. The one exception is an imported game that stays private: its host can [let exact files of the original project through](../ops/external-game-release-proof.md#files-that-keep-a-game-private). Derivatives retain their source rights and attribution.

The limits are **25 MiB per file** and **64 MiB of vendored assets per game snapshot**; exceeding either points to the host blob store. The commit boundary enforces both limits along with its other file-type and diff limits.

## Current tooling

The instance scaffold permits game-owned files under `games/<game>/assets/` and `games/<game>/art/` to be staged. The commit boundary checks game-relative paths, hashes, provenance and the snapshot budget, and accepts a vendored file and its lock entry in the same change. The standalone template accepts blob references and game-owned vendored entries. `gm assets register` stores agent-made assets in the host blob store; `gm assets vendor` can move a qualifying locked game-owned file into the repo. On the host, builds and publishes compare vendored files with every library file and read source rights from current cards, requiring complete extractions only for the packs the game ships. For offline checks, `gm assets inventory` writes an optional `assets.inventory.json`; once committed, its packs (those the game uses) must match the host library.

The vendoring commands refuse library entries. `gm assets use` still automatically copies selected Pixel Art Atlas rows, so do not use those rows while that automatic copy remains. Ignore rules do not untrack files already committed.
