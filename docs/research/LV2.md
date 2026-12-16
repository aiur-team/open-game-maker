# LV2: game-owned assets in game repos

Pickup review for #3103 against OGM main `38b7aac60b25d75cad64a41eb0182522b7af7a31`, refreshed after rebasing onto
`96055874aa5c9263826224ce72347d56708ef605` (which includes PR #3178).

## Existing behavior and gaps

- PR #332 already made the asset builder resolve vendored entries from the game repo and library entries from the host.
  The lock schema accepts both sources and retains legacy entries with no `source`.
- The PR boundary already reads the head lock, but it read the root lock even for a game inside a monorepo. The inline
  commit boundary read the base lock even when the new lock was part of the same change. Both need the selected game's
  lock at the state being checked.
- A matching hash alone did not prove that a changed file occupied the path pinned by that lock. Edits, deletions, and
  renames of locked files must update the corresponding path and hash, including outside `assets/` and below 32 KiB.
- The standalone template accepted blob entries only. It needs to accept redistributable game-owned vendored entries
  while continuing to refuse library entries and private values.

## Lock convention

Use `t3:<game-slug>/<normalized-repo-path>` for a game-owned asset ID. The ID follows the existing tier-3 schema, so
normalize names that contain characters the ID does not allow; `path` preserves the exact filename relative to the game
root. For example, a file at `games/x/art/sheet.png` is pinned by `games/x/assets.lock.json` with ID
`t3:x/art/sheet.png` and path `art/sheet.png`.

Set `source` to `vendored`, pin each file's SHA-256, and retain its licence and rights. The existing
`credit.source.label` marks provenance as `generated`, `agent-generated`, or `upstream`; an upstream URL can be
recorded in `credit.source.url`. Derivatives use the existing `derived from …` credit and `derived_from` IDs. Repo
copies must permit free redistribution. This uses the existing credit contract; no schema minor bump or additional
lock field is needed.

The proposed LV1 threshold is 25 MiB per file and 64 MiB of vendored files per game. Library pack files stay in the
host library and should be referenced rather than copied into a game repository.

## Verification and limitations

Synthetic tests exercise a 300 KiB file with its updated lock, stale locks, nested game paths, deletions, renames,
restricted rights, size limits, and standalone generated, upstream and derived files. The build and vendor command
compare lock hashes with manifests, cards and the actual files in the host library, including uncarded files. They
require a readable catalogue and refuse missing catalogued packs, malformed manifests and unsafe links. An empty or
incomplete host library cannot prove the contents of packs omitted from its catalogue, so the catalogue and host library
must describe the full library. Checking matching file sizes avoids hashing unrelated large files but still requires a
filesystem walk; large-library performance has not been benchmarked.

The boundary and build resolve library derivatives from current host cards and refuse unknown, restricted, cyclic or
unverifiable provenance. The commit service needs `OGM_ASSETS_ROOT` for off-lock library sources. Standalone callers
must supply verified source rights for off-lock derivatives; generated and upstream files need no such source.
