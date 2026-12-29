# Changes from gamedev-skills/awesome-gamedev-agent-skills@184b72be02884f782a0058f2eeae2ce4277453e4

Modified under Apache License 2.0 §4(b). Skills are flattened from `skills/<category>/<skill>/` to `<skill>/`. Every
file gains `license`, `source` and `modified: true` front-matter keys. Engine-specific prose (Godot, Unity, Unreal)
was replaced with its Phaser 4.2 / three.js r186 / browser equivalent, and "watch real players" steps now say to run
`gm run` and read the sheet. The set's five engine skills are pages of `gm-phaser` and `gm-three`; their changes are
listed in `licenses/gamedev/CHANGES.md` there.

## Left out, and rewritten elsewhere

`audio-design`, `camera-systems`, `game-feel`, `game-jam`, `game-ui-ux`, `input-systems`, `level-design`, `physics-tuning`,
`platformer`, `procedural-gen`, `prototype-fast` and `save-systems` are no longer copied (#4683). What our own skills lacked was
rewritten into them; each such page names this source: `skills/gm-audio/references/music.md`,
`skills/gm-game-feel/references/camera-3d.md`, `feedback-tiers.md` and `platformer.md`,
`skills/gm-level-design/references/jump-reach.md`, `noise-and-scatter.md` and `procedural-layouts.md`,
`skills/gm-new-game/references/prototype-ladder.md`, `skills/gm-performance/references/physics.md`,
`skills/gm-progression/references/saves-and-unlocks.md` and `skills/gm-ui-hud/references/menus-and-motion.md`. The licence and
notice beside this file cover them, and the cards that name this source.
