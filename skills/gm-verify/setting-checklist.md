# Setting visual gate

For every environment, inspect settled captures covering the playable edges and all visible off-map space at desktop
and phone sizes. Apply [natural environments](https://github.com/its-everdred/open-game-maker/blob/main/preferences/natural-environments.json). Record each item as pass,
fail, or unchecked with evidence; unchecked is not a pass. Fix failures before shipping:

- Ground, grass and paths blend with the made smooth-transition tiles; no hard seams.
- Paths have forest-scene-level detail, including lush foliage and bushes appropriate to the setting.
- Wooded boundaries have varied trees scattered at the edge, thickening into irregular dense forest; no straight line.
- Visible off-map space is dressed with dense tree clusters and sparser scatter, not bare.
- Stones form natural irregular clusters and scatter, not square-edged stones or grids; inspect alternate tilesets and packs if needed.
- `gm maps check` (gm-level-design) reports no errors and every warning is answered in the workpad.
- `gm verify scene <game> <scene>` has no unexplained finding.

If a view or boundary is not visible, capture it separately or report it unchecked. Non-wooded settings mark the forest
and off-map tree checks not applicable with a reason; do not add forest where the setting does not call for it.
