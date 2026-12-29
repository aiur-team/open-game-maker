# {{slug}}: notes for coding agents

This repository is one game; its root is the game root. Start with the `gm-core` skill (provided by the platform);
it routes to the other `gm-*` skills and carries creator preferences. Run `gm prefs list` and `gm prefs check`.

{{index}}
## Commands

CI (`ci / required`) runs exactly these:

- `pnpm install --frozen-lockfile`
- `pnpm run typecheck`
- `pnpm run lint`
- `pnpm run build`
- `pnpm run test`

## Rules

- `upstream/` is pinned by `source.json`; change both together, and never edit `generated/`.
- Core and the conformance kit are pinned in `vendor/`. Move it with `scripts/bump-core.sh`, never by hand.
- `assets.lock.json` holds blob references and small game-owned vendored files with free redistribution and verified provenance. See [the asset policy](https://github.com/its-everdred/open-game-maker/blob/main/docs/reference/game-assets-in-repo.md). Never commit library pack bytes, private or proprietary asset bytes, keys or `.aiur/config`.
- Open the pull request with `Closes #<issue>` as its first line and a `## Local tests` section listing each command
  you ran and its result.
