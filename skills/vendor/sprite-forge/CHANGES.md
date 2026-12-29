# Changes from 0x0funky/agent-sprite-forge@5324342fdfab72430f4e9604f3fe427009f8596d (v0.4.0)

The five skills (`codeart2d`, `generate2dmap`, `generate2dmedia`, `generate2dsprite`, `video2dsprite`) are copied
whole. Every markdown file gains `license`, `source` and `modified` front-matter keys. Files with `modified: true`
also gain a first line pointing at Game Maker's Sprite Forge rules in `gm-asset-variants`:

- generate2dsprite/SKILL.md: the rules pointer.
- generate2dmap/SKILL.md: the rules pointer.
- generate2dmedia/SKILL.md: the rules pointer.
- video2dsprite/SKILL.md: the rules pointer.

- generate2dmedia/scripts/cli_media.py: `codex_argv` takes the model and effort from the host's
  `~/.config/ogm/image-model.json` when it exists (Kevin 2026-12-14: images always on the strongest model).

No other file is changed.
The repository's `docs/`, `shared/`, `src/`, `tests/` and `tools/` are not vendored (each skill ships its own copies
of the shared scripts).

Run the scripts with the Forge venv (`~/.local/share/ogm/forge-venv/bin/python`). Game Maker's rules for using them
(no provider keys, images only through the mock broker, pack references only with `style-reference` rights) live in the gm skills
that name them, not here.

2026-12-02: the rules pointer now names the broker-only rule (generation is authorised; no ask needed), matching
`gm-asset-variants` (Generation).

2026-12-29 (#4687): generate2dsprite/SKILL.md step 2 names the broker instead of a Codex route, and the `broker` route
of generate2dmedia (`scripts/route_media.py`, `references/route-media.md`) takes at most 4 references, as the broker does.
