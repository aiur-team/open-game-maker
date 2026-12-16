# Game assets in repositories

[D-ASSETS-REFERENCE](../plans/ogm-v1-build/decisions.md#d-assets-reference--game-repos-reference-the-instance-asset-library-kevin-2026-11-02-0805) keeps the instance's multi-terabyte asset library on the host. Its 2026-12-15 amendment permits small, compact game-owned assets in any game's repository when their rights permit it. Ownership and rights still determine where the bytes belong:

| Asset | Where it belongs | Example |
| --- | --- | --- |
| Small game-owned asset | In the game repo, recorded as `vendored` with a hash, licence and provenance | A generated character sheet, or a freely redistributable image shipped by the game's upstream |
| Instance library pack asset | On the host, referenced as `library`; never copy the pack bytes into the game repo | A tree model from an installed asset pack |
| Heavy game-owned asset | In the host blob store, referenced by hash as `blob` | A large music file created for the game |
| Private or proprietary data | In the host blob store when permitted for the instance, or in [player-owned storage](owned-game-data.md) | A private game-specific file, or a player's legally acquired game data |

Rights take priority over size: a small private file or a small library asset does not become a repo asset. An upstream asset belongs in the repo only if its rights permit the repository's intended distribution. Derivatives retain their source rights and attribution.

The proposed default is at most **25 MiB per file** and **64 MiB of vendored assets per game snapshot**; exceeding either points to the host blob store. The existing commit boundary enforces the 25 MiB per-file limit, along with its other file-type and diff limits. The 64 MiB snapshot budget is a proposed default, not an enforced limit; see [OQ-3](../research/2026-12-15-love-runtime/requirements.md#open-questions-non-blocking-recommendation-in-each).

## Current tooling

[#3103](https://github.com/its-everdred/open-game-maker/issues/3103) tracks support for adding or updating a game-owned vendored file and its lock entry together, checking provenance and the snapshot budget, and accepting such entries in the standalone template. The instance scaffold permits game-owned files under `games/<game>/assets/` and `games/<game>/art/` to be staged. The current commit boundary requires matching vendored lock entries for paths it receives beginning with `assets/` and for binaries over 32 KiB elsewhere. In an instance repository, a path beginning `games/<game>/assets/` is not covered by the first check, so a binary of 32 KiB or less can pass without a matching lock entry. The boundary does not enforce provenance or the proposed snapshot budget. The standalone template accepts blob entries only, and `gm assets register` stores agent-made assets in the host blob store. Continue using the existing supported paths until the relevant tooling changes land.

`gm assets vendor` currently allows a freely redistributable library entry to be copied into a repo. `gm assets use` also automatically copies selected Pixel Art Atlas rows. The amended policy requires library pack bytes to stay on the host: do not vendor library entries or use Pixel Art Atlas rows while that automatic copy remains. Ignore rules do not untrack files already committed.
