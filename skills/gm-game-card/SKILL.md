---
name: gm-game-card
description: Load for any game logo, thumbnail, or game-card refresh (new games and imported games). Picks existing art in priority order, renders Tiled maps or clean gameplay moments, trims logos cleanly, composes every platform card size, runs card checks, and frames a three-choice phone review card.
---

# Game card (logo and thumbnail)

This skill owns a game's **logo and thumbnail** on its games-list card, detail view, loading screen and link preview.
Other skills (`gm-image-mock`, `gm-design-mock`, `gm-asset-showcase`, `gm-import-game`, `gm-new-game`) point here.

Before changing any card media, check the published game, `design/MEDIA.md`, the decision inventory and merged media
PRs ([approved state and media](../gm-core/references/decision-inventory.md#approved-state-and-media)). A picture the
creator supplies or approved is final and used as it is; replace it only on their explicit request.

## 1. Take what is there first

Work down each list in order and record why you moved down a step.

- **Logo**
  1. A logo file already in the game or its repository (or the New Game selected logo from `logo.localPath` / `context.mjs --logo`).
  2. The game's title screen with its background removed and trimmed cleanly (`scripts/trim-logo.mjs`).
  3. Made new through the broker (`gm-image-mock`) only when the creator asks for it.
- **Thumbnail**
  1. A clean moment of the running game captured without menus, HUD or numbers (`gm shot` or `gm-trailer/scripts/capture.mjs` on a play scenario with menus hidden).
  2. The game's own map drawn from its map files (Tiled `.tmx`/`.tsx` and similar) with its own tilesets at a whole-number scale (`scripts/render-tiled.mjs`).
  3. The game's own title or store picture (set `logoInArt: true` in `gm.manifest.json` when the picture already carries the title; do not extract a logo).
  4. Made new last through `gm-image-mock`:
     - Show the game's own play pieces as they look in the game (for a falling-piece puzzle, only its pieces), never generic characters.
     - Keep the art title-free with a calm centre (~50% width × 45% height: sky, light or ground, no faces or key props); every prompt asks for it, code checks detail there against the edges and edits once when it fails. Nothing draws text or a logo into the background (Kevin, 2026-12-20).
     - Design around the actual logo: composite it over every candidate before posting, at tile size. When the logo carries its own style or viewpoint, make art in that style and viewpoint, with the logo attached as reference. Never put a dark circle, vignette or blob behind the logo; fix the art.
     - The prompt carries what is chosen so far (genre, style, look, vibe, title, description, sound mood) plus pictures of chosen catalogue assets whose rights include `style-reference`; attach the game's real kit sprites. A creator's sketch is an idea, not something to trace.
     - Background and logo stay separate layers; a separate logo ships with a transparent background. New Game's Background tab makes the first 3:2 plate; once picked, a background job recomposes it as the 2:3 vertical version (never stretched), and the pair is the loading art (Kevin, 2026-12-20).
     - Show the creator composites within the first hour, not after many private tries.

## 2. Scripts

All scripts live in `scripts/` and use `sharp` already installed in the workspace (no extra packages):

```sh
# 1) Find logo and map candidates in a repo and inspect them side by side. When the game's media live in the asset
#    store (assets.lock.json `source: blob`), point --repo at its built dist/ (`gm build`); skip old review/ options.
node .claude/skills/gm-game-card/scripts/find-assets.mjs --repo <game-repo> --out review/<ticket>/sheet.png --json review/<ticket>/assets.json

# 2) Render a Tiled map (.tmx with external .tsx or embedded tilesets, csv or base64/zlib, flips) at integer scale
node .claude/skills/gm-game-card/scripts/render-tiled.mjs --map <path/to/map.tmx> --out review/<ticket>/map.png --scale 2

# 3) Trim a logo to its edges: transparent background, no halo
node .claude/skills/gm-game-card/scripts/trim-logo.mjs --in <raw-logo.png> --out review/<ticket>/logo.png

# 4) Composite logo over thumbnail and write every real platform size + card-manifest.json
node .claude/skills/gm-game-card/scripts/compose-card.mjs --bg review/<ticket>/bg.png --logo review/<ticket>/logo.png --out-dir review/<ticket>/card --meta review/<ticket>/sources.json

# 5) Check stretching, pixel-art integer steps, smallest-card readability, badge clearance, licences and AI metadata
node .claude/skills/gm-game-card/scripts/check-card.mjs --dir review/<ticket>/card
```

Platform sizes written by `compose-card.mjs` come directly from the codebase (`scripts/lib.mjs`):
- **List tiles (`@ogm/contracts` tile slots at 2×, `gm images compose`)**: `351×197` (phone upright, smallest), `422×237` (phone sideways), `410×231` (tablet upright), `480×270` (tablet sideways and desktop).
- **Responsive list widths (`display-images.ts` 16:9 tiers and hero cover)**: `320×180`, `640×360`, `960×540`, and `1440×810` (`thumbnail.png`).
- **Device viewports (`@ogm/contracts` viewports)**: `390×844` (phone upright), `844×390` (phone sideways), `820×1180` (tablet upright), `1180×820` (tablet sideways), `1920×1080` (desktop).
- **Link preview (`display-images.ts` social preview)**: `1200×630` JPEG (`#282828` matte).

## 3. Rules (`scripts/check-card.mjs` enforces these)

- **Never stretched** ([image-distortion.md](../gm-ui-hud/references/image-distortion.md)): scale both sides alike, or crop. Pixel art scales only at whole-number steps (`1×`, `2×`, `3×`, …) with hard edges (nearest-neighbour).
- **Readable at the smallest card**: on `tile-phone-portrait` (`351×197` at 2×), the logo sits inside the `games-list.css` slot (`left: 10%`, `width: 80%`, `top/bottom: 9%`), stays inside the 5% safe margin, clears the corner badges (new badge, close button, build chip), meets `>= 16 px` CSS height and `>= 3:1` luminance contrast against the background behind it.
- **Provenance and AI markers**: record `sources` (`role`, `origin`, `license`) with every card. Mark every generated picture as generated in its manifest and PNG metadata (never as a visible badge on app screens, preference `ai-asset-markers`).
- **Private stays private**: never copy a private or imported game's art, logo, map or name into a public repository or public docs.

## 4. Review and refresh

- **Three choices on one card** (preference `mockup-options-max-3`): offer at most three distinct options on a single review card, shown as real games-list cards on a phone (`compose-card.mjs --phone-review a.png,b.png,c.png --out review/<ticket>/phone-review.png`), never bare background art. Post phone portrait first via `gm decide`.
- **Ship and check**: put `public/media/thumbnail.png` and `public/media/logo.png` (or `logoInArt: true`) in the game, run `gm check` and `gm check images`, and let `gm publish` build responsive variants and the `1200×630` link preview.
- **Refresh rule**: whenever a ticket shifts art direction, the logo, or the core scene look drastically, file a card refresh ticket so the games list stays current.

## Other skills and tools

This skill's tools, preferred first: [external-resources.md § Video and trailers](../gm-core/references/external-resources.md#video-and-trailers).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm check`, `gm check images`, `gm context`, `gm decide`, `gm images compose`, `gm options check`, `gm publish`, `gm shot`; scripts: `scripts/find-assets.mjs`, `scripts/render-tiled.mjs`, `scripts/trim-logo.mjs`, `scripts/compose-card.mjs`, `scripts/check-card.mjs`.
