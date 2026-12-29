# Changes from gamedev-skills/awesome-gamedev-agent-skills@184b72be02884f782a0058f2eeae2ce4277453e4

Modified under Apache License 2.0 §4(b). Each upstream skill is one page of `gm-three`: `<skill>/SKILL.md` is
`references/<topic>.md`, its own reference page sits beside it. Every file gains `license`, `source` and `modified`
front-matter keys; `source` names the upstream path. Engine-specific prose (Godot, Unity, Unreal) was replaced with
its Phaser 4.2 / three.js r186 / browser equivalent. Files with `modified: true`:

- references/scene-setup.md: jsDelivr import map replaced with Vite imports; JavaScript rewritten to TypeScript; the WebGPU block imports `three/webgpu`; description and the PixiJS pointer updated; links to the other manuals point at their pages here.
- references/scene-graph.md: JavaScript rewritten to TypeScript (typed dispose traversal).
- references/gltf-loading.md: JavaScript rewritten to TypeScript (`GLTF` types, typed mixer and actions); links to the other manuals point at their pages here.
- references/loaders-and-animation.md: jsDelivr Basis transcoder URL replaced with decoders copied to Vite's `public/`; JavaScript rewritten to TypeScript.
- references/materials-lighting.md: JavaScript rewritten to TypeScript; links to the other manuals point at their pages here.
- references/materials-lights-table.md: JavaScript rewritten to TypeScript.
