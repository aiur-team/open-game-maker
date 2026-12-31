---
name: gm-three
description: Load when you write or fix three.js code and need its API - scene, renderer and render loop, cameras, geometry, instancing, materials, textures, lighting and shadows, loading glTF or GLB models, animation mixers, raycasting, shaders, post-processing, frame cost. One page per topic; open only the one you need.
---

# three.js manual

Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
A page that names a `threejs-<topic>` skill means `<topic>.md` here; the pages it names without a file here are not vendored. Licences and changes: `licenses/`.

| When | Open |
|---|---|
| starting a scene: imports, renderer, loop, resize | [scene-setup.md](references/scene-setup.md), then [scene-graph.md](references/scene-graph.md) |
| cameras, fog, tone mapping, transforms, math, cleanup | [fundamentals.md](references/fundamentals.md) |
| shapes, 3D text, vertex buffers, instancing, batching, points | [geometry.md](references/geometry.md) |
| choosing materials and lights, or a model that looks black, flat or wrong | [materials-lighting.md](references/materials-lighting.md), values in [materials-lights-table.md](references/materials-lights-table.md) |
| the whole material API: PBR, toon, blending, node materials | [materials.md](references/materials.md) |
| light types and units, shadow maps, environment light, probes | [lighting.md](references/lighting.md) |
| textures: colour space, UVs, canvas, KTX2, render targets, memory | [textures.md](references/textures.md) |
| a GLB and its clips, or one that loads at the wrong scale | [gltf-loading.md](references/gltf-loading.md), then [loaders-and-animation.md](references/loaders-and-animation.md) |
| other loaders, Draco, meshopt, progress, caching, disposal | [loaders.md](references/loaders.md) |
| keyframes, skinned clips, blending, morph targets | [animation.md](references/animation.md) |
| raycasting, picking, camera controls, drag, gizmos | [interaction.md](references/interaction.md) |
| bloom, depth of field, ambient occlusion, screen effects | [postprocessing.md](references/postprocessing.md) |
| custom GLSL or TSL shaders | [shaders.md](references/shaders.md) |
| draw calls, LOD, memory, a slow frame | [performance.md](references/performance.md) |
