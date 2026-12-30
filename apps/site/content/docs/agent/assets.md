---
title: Assets and rights
summary: Find assets on their cards and use them only as their licence allows.
section: Build a game
order: 3
kicker: Guide
pair: create
---
## Assets first

Search the installed library before making anything (`gm-assets`):

1. **Installed assets.** `gm assets search`, `gm assets facets` and `gm assets info` read the cards; `gm assets sheet` renders a labelled lineup to compare candidates (`--collections`: one numbered image per source and type for item reviews).
2. **A free download** with a verified licence, installed through intake (`gm-asset-intake`).
3. **A variant** cloned from a library asset, never an edit of the original (`gm-asset-variants`).

Record an asset with `gm assets use` as soon as the code names it: the build fails on an unlisted id. A game commits `assets.lock.json` references, never asset files.

## Asset cards

Every asset has a card: what it is, its style family, views, tags and its rights. Cards are written by intake code and confirmed by an admin; models propose tags, never rights.

## Scope for a game

`assets.scope.json` in the game's folder selects the artists, styles, collections and sub-collections a game draws from, with explicit exclusions. The game's asset screen links to scope settings. `gm assets scope` shows or edits the selection; use `gm assets search --game <slug>` to search within it. An `--any-scope` search requires a reason and does not change the scope. Scope narrows discovery; it does not grant rights.

## Rights

{{rights}}

## Rules that never bend

- **Check the use.** Do only what `rights.uses` lists. Using an asset in the game needs `in-game`; reading it with any model needs `vision-input`; sending it as an image-generation reference needs `style-reference`.
- **No-AI assets.** An asset without `vision-input` or `style-reference` never reaches a model or image generation. `processing: local-only` bytes never leave the machine.
- **Paid assets stay local.** Never send a paid asset to a cloud service, even as a reference.
- **Redistribution.** `none` never leaves the library; `in-build` ships only inside a built game; only `free` may be shared as files.
- **Audience.** A `private` asset never appears on a public build or page.
- **Credits.** Keep `attribution` text with the game's `CREDITS.md`.
