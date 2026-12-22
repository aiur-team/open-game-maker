---
title: Publishing
summary: From a merged change to a build players can open.
section: Build a game
order: 8
kicker: Guide
pair: play
---
## Preview

`gm preview [--ticket <number>] [--branch <id>]` builds the workspace for the creator's review without touching the live release. The verdict returns to the ticket.

## Publish

`gm publish <slug>` builds a registered game at its repository's main, or `--sha <ref>`, and publishes it. It runs on the host, by the operator; `--dry-run` shows the registered game's facts without building.

The Executor's standalone release workflow supplies `--expected-binding <receipt>` to verify the game, repository, checkout, and daemon again when the build is uploaded.

`gm publish <slug> --check [--checkout <path>] [--sha <ref>] [--repo-visibility <public|private>]` checks the committed game tree against the same source boundary rules used at release, without network access or an upload. It defaults to `HEAD` in the current checkout. The host's game registration, profile terms and commit-service blocklist are read locally, and the checkout's origin must match the registered repository. For a game registered as private, pass the repository's verified current GitHub visibility; the check stops if it is unavailable. A game registered as public always uses the public rules. A refusal exits 1, and unavailable host policy exits 75. Add `--json` for a machine-readable boundary verdict. Checks that require the built release still run during publish.

Until [open-games#1961](https://github.com/its-everdred/open-games/issues/1961) is complete, rights-only findings for Blobs and RestoreBound in `its-everdred/open-games` are reported without failing the check; the JSON verdict remains `allowed: false`. Hosted publication still refuses those findings.

Both publish checks allow generic role labels such as “QA Player” when they belong only to registered QA accounts. They still check account email addresses, custom QA display names and ordinary users' protected names.

## What ships

- Only assets whose rights allow `in-game` and whose audience fits the build.
- `CREDITS.md` with every required attribution.
- No inspiration images, source maps or raw asset files.

## Game UI galleries

A game may declare a component gallery in `design/ui-library.json` with a `gallery` path, for example
`design/ui/States.dc.html`. Keep the HTML and its dependencies together in a dedicated directory inside the game and
outside Vite's public directory. A declared gallery requires both directories to be free of symbolic links. The build
publishes the gallery under `ui-library/`, where anyone with access to the build can open it on demand.

Record gallery media in `assets.lock.json` with matching bytes, credits, and redistributable in-game rights for a
public audience. In managed `open-games` builds, `gm assets register` moves the original into blob storage. Copy each
registered gallery asset from `$OGM_BLOB_ROOT/blobs/sha256/<sha256>` back to its locked path before Vite runs. Use the
hash and path from `assets.lock.json` so a clean checkout produces the same gallery. Add the restored file paths to the
game's `.gitignore` so the publish source-integrity check accepts the build. Set `--phase lazy:ui-gallery` when
registering gallery-only assets so their generated copies stay out of gameplay startup.

For a standalone fork, copy locked library assets from the staged asset directory into the gallery before each Vite build,
including the test-mode build. Remove the temporary source copies when Vite finishes, even on failure, so the publish
source-integrity check can pass. A gallery made with HTML and CSS alone needs no asset staging.

Use relative URLs for local fonts and other dependencies, and keep media and JavaScript in separate files. The build
warns and omits galleries with missing locked media, unverified media or content flagged by the game's static content
security policy checks. It skips hidden files, Markdown and source maps, and fails if the declared gallery is missing
or it finds a symbolic link. The artifact host generates compressed `.br` sidecars. Leave them out of the gallery
source. Use mobile-safe assets and manually review the provenance of inline SVG and dynamically constructed content. Automated
checks cover separate media files and recognizable data URLs. For a starter with registered assets, produce the asset
manifest with `gm build assets` before running the template's Vite build.

## Releases

Every publish is a release. Creators can preview design changes on an editable copy. Map maker saves update a scene shared by the whole game. Agent jobs build from the main version.

## Handheld export

The [Steam Deck shortcut](/docs/steam-deck/) opens the hosted app and plays published releases over the internet. Native offline game bundles for handhelds are planned. Apply the asset rights checks when exporting those bundles.
