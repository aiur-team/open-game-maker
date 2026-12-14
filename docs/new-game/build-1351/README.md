# New Game build review (#1351)

Historical review: the Camera step was later removed by #1975; the selected style pack now supplies the camera.

Captures of the merged build (PR #1804) at phone size (390 × 844), with the real installed pack catalog served as
`/api/catalog/style-families` and the other API calls mocked by the web e2e fixture.

- `ssi-*`: SmallScaleInt. Camera allows Isometric only. No world is dimmed: the SmallScaleInt packs carry no setting
  data in the index, and a look whose packs name no setting leaves every world open.
- `tiny-*`: Kenney Tiny (Pixel art). Camera allows Top-down only. With Top-down, Sci-fi, Western, Pirate and Horror are
  dimmed; Fantasy and Modern stay open.

Still open on #1351:

- Option tiles show icons; pack stills need a rights-gated serving path.
- KayKit, SmallScaleInt, LimeZu Modern, LimeZu Fantasy and Leartes Cosmos have no camera or setting data in the
  index, so the form filters nothing for them beyond the look's own views.
