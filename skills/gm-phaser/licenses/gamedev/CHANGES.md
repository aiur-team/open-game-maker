# Changes from gamedev-skills/awesome-gamedev-agent-skills@184b72be02884f782a0058f2eeae2ce4277453e4

Modified under Apache License 2.0 §4(b). Each upstream skill is one page of `gm-phaser`: `<skill>/SKILL.md` is
`references/<topic>.md`, its own reference page sits beside it. Every file gains `license`, `source` and `modified`
front-matter keys; `source` names the upstream path. Engine-specific prose (Godot, Unity, Unreal) was replaced with
its Phaser 4.2 / three.js r186 / browser equivalent. Files with `modified: true`:

- references/core.md: JavaScript rewritten to TypeScript (typed `GameConfig`, scene fields and lifecycle parameters); the PixiJS pointer removed; links to the other manuals point at their pages here.
- references/scene-flow.md: JavaScript rewritten to TypeScript.
- references/arcade-physics.md: JavaScript rewritten to TypeScript (typed Arcade sprites, groups and collision callbacks; the hit handler is a local function); links to the other manuals point at their pages here.
- references/bodies-and-collision.md: JavaScript rewritten to TypeScript (typed collide and process callbacks); its pointer to the main page names that page here.
