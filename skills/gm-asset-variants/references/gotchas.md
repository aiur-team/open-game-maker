# Model variant gotchas

- Many low-poly kits use one shared colour-map texture per model. `--recolour` multiplies that whole material, so on a
  single-material character it tints everything; use a lighter colour than you think, or tint at runtime instead.
- Some kits' colour maps are gradient swatches (U picks a swatch, V runs along a gradient). Sample one flat tone per
  surface and remap whole swatches, never single pixels (the pack doc says which kits do this).
- Rigs often share joints across a character set. A prop on a hand joint follows that joint's animation, so check the
  prop in a moving clip, not only the rest pose.
- `gm assets variant` does not scale or offset a prop. If a prop is the wrong size for the hand, pick another prop or
  script a scaled copy and register that with `--from`.
- Variants are made from library models only; to change a variant, make a new one from the same library source.
- Merged parts from two kits keep their own materials and textures; they stay separate meshes in one file.
- Variants are ordinary models: the game instances them like any other, with no extra cost per copy.
- Check a whole variant set in proportion, not one row at a time: a lineup at real scale with a scale bar shows a
  piece at the wrong height or standing off its origin.
