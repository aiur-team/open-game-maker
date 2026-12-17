# Published screenshot evidence

`apps/site/screenshots.json` lists marketing-site screenshots and clips with their file hashes and source builds.
The release host runs `ogm-qa-screenshot-refresh.timer` every five minutes. It checks the listed games against the
builds the app serves, so pending publish attempts cannot make a screenshot stale. It recaptures a changed serving
build or release, including a rollback, into `${OGM_QA_ROOT:-$HOME/.local/state/ogm/qa}/screenshots`. The inventory's
`captureGames` list can request private QA evidence for games without a site slot. A failed capture
leaves the previous complete set available and is retried on the next run. Check the service journal for stale
public files or capture failures. Screenshot QA runs independently of game publishing and release health.

Run `ops/bin/ogm-host-setup.sh` on the release host to install the timer. To verify it, run
`systemctl --user start ogm-qa-screenshot-refresh.service`, then inspect
`journalctl --user -u ogm-qa-screenshot-refresh.service -n 50` and the private capture directories.
Run the site check by itself from the repository root:

```
gm qa screenshot-check
```

It exits 1 when a shown image lacks current build or release provenance, or its bytes differ from the inventory.
For offline diagnosis, `--ledger <publish-ledger.ndjson>` compares build IDs against the host's recorded attempts.

To capture one exact serving build into private storage:

```
gm qa screenshot-capture <slug> <build-id> <full-sha> --out <private-screenshot-root>
```

The capture loads the build in the signed-in app shell. Provision the QA player for listed releases with
`ops/bin/ogm-qa-health-sessions --player` and the QA maker for authorized private builds with `ops/bin/ogm-qa-session`.
The command checks the selected QA account's game access before opening a browser. Each viewport starts fresh
without reading or writing player saves.
It captures phone portrait first, then phone landscape, both tablet orientations and desktop. It keeps the previous complete set if
a capture fails. Open each image before using it because a nonblank first frame can be the game's loading screen.

The automatic capture records the boot view as QA evidence. For a site slot, replay the scene or interaction it shows
at its existing aspect ratio. The Blobs Versus posters and timed clips come from the same match. The Goblin Cellar
review stills show Mine Hall, Pit Crossing and Room Props in portrait and landscape. The editor still and the Games
list stills require their matching app views. When replacing a slot, record the new file hash, each shown released game's
build ID in `builds`, its commit SHA in `buildShas`, and its serving release ID in `releaseIds` when available.
The Games list also shows Restorebound's Coming soon card artwork, which is available before the game is playable.

Keep new private game captures in private storage. The existing Dusk Helm pictures stay on the public front page
(creator, 2026-12-14, `dec_615bed258b865f55`, “Keep Dusk Helm: Like.”). The inventory marks those appearances as
historical and still verifies their file hashes.

| Surface | Source |
| --- | --- |
| App tiles, game pages and manifest media | The build supplies the tile and cover art, loading images and trailer. `services/api/src/games/media.ts` resolves these files for the app. Replace a gameplay-derived asset in the game repository. Core [#793](https://github.com/its-everdred/open-game-maker/issues/793) owns the thumbnail and trailer workflow. |
| App prototype showcases | The web showcase records select authored scenes and art for prototype entries. |
| Marketing site | The files under `apps/site/public` are inventoried in `apps/site/screenshots.json` and checked against serving releases. |
| Catalogue thumbnails | Asset-card previews and asset-set showcases depict library content. Refresh them with their asset or set. |
| Docs, review cards and save history | Design exports, review evidence, and save thumbnails preserve the state they document. Their original capture stays tied to that state. |
