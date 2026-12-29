# Changes from 0x0funky/agent-sprite-forge@5324342fdfab72430f4e9604f3fe427009f8596d (v0.4.0)

Two of the five skills, `codeart2d` and `generate2dsprite`, are here. Every
markdown file gains `license`, `source` and `modified` front-matter keys. Changed files:

- generate2dsprite/SKILL.md: the rules pointer, the skills left out, and a description without them.
- codeart2d/SKILL.md: the skills left out, and a description without them.

No other file is changed.
The repository's `docs/`, `shared/`, `src/`, `tests/` and `tools/` are not vendored (each skill ships its own copies
of the shared scripts).

Run the scripts with the Forge venv (`~/.local/share/ogm/forge-venv/bin/python`). Game Maker's rules for using them
(no provider keys, images only through the mock broker, pack references only with `style-reference` rights) live in the gm skills
that name them, not here.

2026-12-02: the rules pointer now names the broker-only rule (generation is authorised; no ask needed), matching
`gm-asset-variants` (Generation).

2026-12-29 (#4687): generate2dsprite/SKILL.md step 2 names the broker instead of a Codex route.

2026-12-29 (#4687): `generate2dmap` (tilemaps, parallax), `video2dsprite` (a clip to frames) and `generate2dmedia`
(provider routing, which our rules forbid) left the pack: no ticket needs them now. The two that stayed
still name them in their text. When a ticket needs one, copy its folder from the commit above, give its markdown files
the front-matter keys and the rules pointer, and list it here and in `../README.md`.
