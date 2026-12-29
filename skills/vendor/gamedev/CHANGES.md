# Changes from gamedev-skills/awesome-gamedev-agent-skills@184b72be02884f782a0058f2eeae2ce4277453e4

Modified under Apache License 2.0 §4(b). Skills are flattened from `skills/<category>/<skill>/` to `<skill>/`. Every
file gains `license`, `source` and `modified: true` front-matter keys. Engine-specific prose (Godot, Unity, Unreal)
was replaced with its Phaser 4.2 / three.js r186 / browser equivalent, and "watch real players" steps now say to run
`gm run` and read the sheet.

- phaser-core/SKILL.md: JavaScript rewritten to TypeScript (typed `GameConfig`, scene fields and lifecycle parameters); the PixiJS pointer removed.
- phaser-core/references/scene-flow.md: JavaScript rewritten to TypeScript.
- phaser-arcade-physics/SKILL.md: JavaScript rewritten to TypeScript (typed Arcade sprites, groups and collision callbacks; the hit handler is a local function).
- phaser-arcade-physics/references/bodies-and-collision.md: JavaScript rewritten to TypeScript (typed collide and process callbacks).
- threejs-scene-setup/SKILL.md: jsDelivr import map replaced with Vite imports; JavaScript rewritten to TypeScript; the WebGPU block imports `three/webgpu`; description and the PixiJS pointer updated.
- threejs-scene-setup/references/scene-graph.md: JavaScript rewritten to TypeScript (typed dispose traversal).
- threejs-gltf-loading/SKILL.md: JavaScript rewritten to TypeScript (`GLTF` types, typed mixer and actions).
- threejs-gltf-loading/references/loaders-and-animation.md: jsDelivr Basis transcoder URL replaced with decoders copied to Vite's `public/`; JavaScript rewritten to TypeScript.
- threejs-materials-lighting/SKILL.md: JavaScript rewritten to TypeScript.
- threejs-materials-lighting/references/materials-lights-table.md: JavaScript rewritten to TypeScript.

## Left out, and rewritten elsewhere

`audio-design`, `camera-systems`, `game-feel`, `game-jam`, `game-ui-ux`, `input-systems`, `level-design`, `physics-tuning`,
`platformer`, `procedural-gen`, `prototype-fast` and `save-systems` are no longer copied (#4683). What our own skills lacked was
rewritten into them; each such page names this source: `skills/gm-audio/references/music.md`,
`skills/gm-game-feel/references/camera-3d.md`, `feedback-tiers.md` and `platformer.md`,
`skills/gm-level-design/references/jump-reach.md`, `noise-and-scatter.md` and `procedural-layouts.md`,
`skills/gm-new-game/references/prototype-ladder.md`, `skills/gm-performance/references/physics.md`,
`skills/gm-progression/references/saves-and-unlocks.md` and `skills/gm-ui-hud/references/menus-and-motion.md`. The licence and
notice beside this file cover them, and the cards that name this source.
