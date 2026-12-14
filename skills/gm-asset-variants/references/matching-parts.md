# Making a part that matches the pack

Creator, 2026-11-10: changing pack models and building new parts is fine; a part that reads as added is not (Blobs
#149's beard and teapot on the KayKit mage were rigid, faceted and flat-coloured). Look for an existing part first:
the game's main pack, then other packs in its set (`gm assets search --set <set>`). Build one only when none fits.
For a 2D sprite part (a hat, a held item) the same test applies at 1x and 4x nearest: the pack's palette ramp, outline
treatment and pixel scale (gm-sprite-animation, pixel standards).

Before modelling anything, read the pack's style from its files, not its thumbnails: `python3 -I .claude/skills/vendor/anymachine/scripts/style-check.py <pack model>` prints vertices per triangle, the colour method and the triangle density. Record what it prints in the pack doc (Open-Games `docs/packs/<pack>.md`) so the next part starts from it.

- **Round, not rigid.** Start from rounded primitives (sphere, capsule, `LatheGeometry`, a box with `RoundedBoxGeometry`-style bevels, a subdivided `ExtrudeGeometry` with a bevel), never raw boxes and cones. Use enough segments to keep the silhouette as smooth as the base model's.
- **Smooth shading.** Merge the vertices (`BufferGeometryUtils.mergeVertices`) and recompute the normals; never call `toNonIndexed()` or use flat normals. 3.00 vertices per triangle means every face is a flat facet, and that is what makes a part look added.
- **The pack's colours, by UV.** Point the part's UVs at swatches of the base model's own atlas and reuse its material. Don't add new flat-colour materials. The colour then lights and tints like the rest of the model, and recolour variants still work.
- **Proportions and fit.** Match the pack's chunkiness: thick strands, big soft shapes, no thin spikes or small detail. Sink the part slightly into the body so no gap or seam shows, and parent it to the right bone so it moves with the rig.
- **A pack part as a starting point.** Reshaping an existing piece (scaling, bending or combining a hat brim, rock or leaf from the pack) keeps the pack's modelling for free. Prefer it over building from nothing.
- **Look and compare.** `style-check.py --standalone <part.glb> <source.glb>...` must pass for a new part (drop `--standalone` for a variant that keeps unchanged source meshes; it exits 1 on a failing added mesh). Then a close-up at 2x play size beside an untouched character from the same pack: if the part is the first thing you notice, it fails.
