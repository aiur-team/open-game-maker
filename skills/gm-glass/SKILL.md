---
name: gm-glass
description: Load when changing the Open Game Maker web app itself (apps/web), its shell, catalogue, menus, settings, chat, editor chrome, review or play-view chrome. Applies the approved OGM Glass system and the creator's app UI rules; it does not govern a game's own art, HUD or controls (gm-ui-hud, gm-input).
---

# OGM Glass web work

## Source of truth

The screen's design in `prototypes/ui/<screen>/`, or its board in `docs/design/ux-canvas/project/` when it has no folder
(the ticket's `Design:` line), wins over everything below, the older `prototypes/ogm-glass/` included; port it by copying its code and pass the full-screen compare ([design-port.md](../gm-core/references/design-port.md)).
Open `prototypes/ogm-glass/index.html` (serve the repo root with `python3 -m http.server 8000 --bind 127.0.0.1`, stop it
when done) and inspect the artboard of the screen you change, at 390×844, 844×390 and desktop. Read
`docs/design/ogm-glass/README.md` (navigation principles), `tokens.json`, `components.md`, `screens.md` and `glass.css`
for its implementation contract. The live design canvas is linked from that README; a canvas change is exported to
`prototypes/ogm-glass/` by `gm-design-prototype` before anyone builds from it.
A ticket for OGM app UI carries the label `design:ogm-glass` (set it when filing); `gm-design-mock` says what it
requires of a mock round.

Match the artboard exactly: layout, spacing, sizes, colours, type, radii and glass effects (preference
`approved-design-parity`: "i care about replicating even the smallest details"). Build from the shared components in
`apps/web/src/components/glass/` and the generated tokens; after editing `tokens.json`, run
`node apps/web/tools/generate-glass-tokens.mjs` and commit any changes to the generated
`apps/web/src/glass-tokens.css` and `apps/web/public/glass-pointer-tokens.css` (`--check` verifies both). Never create
a competing design system or change a game's own art to match app chrome.

For web craft, load the [impeccable skill](../vendor/impeccable/impeccable/SKILL.md) (`critique`, `polish`,
`layout`, `typeset`, `adapt`; `gm-core` ([build-offline.md](../gm-core/references/build-offline.md)) sets its environment). The artboard and the creator's decisions win over its
suggestions.

## Library upkeep

For core UI, the [source size gate](https://github.com/its-everdred/open-game-maker/blob/main/scripts/source-size.mjs) caps files at 500 lines, JS and TS functions at 100, and React components at 250.

Find components in the catalogue at `/settings/tools/ui` and the rules in `docs/design/ui-library.md` (core #2422): never write
your own button, card, modal, form-control or progress CSS on a screen; add a missing variant to the library and its
catalogue entry (`apps/web/src/routes/admin/ui/catalogue.tsx`). CI's UI library gate (`node apps/web/tools/ui-lint.mjs`)
fails new raw colours, box-shadow or backdrop-filter recipes and raw controls outside the library, in the app, the site
and the host overlay drawn over games; run it before the PR, and never raise its baseline. impeccable's suggestions are
applied through library tokens and components, never as screen CSS. A UI PR's review card carries `"ui_library"` from
`node apps/web/tools/ui-lint.mjs --card origin/main` (rules in `docs/design/ui-library.md`).
A PR that adds or changes a reusable app UI component (a shared control, card, sheet, list or overlay) builds it from
`apps/web/src/components/glass/` and the tokens, adds or updates its row in `components.md` and its screen in
`screens.md`, and writes `Executor: canvas <component>` in the workpad: workers have no canvas tool, so the Executor
carries it to the canvas and the export. Building from an exported design is [gm-design-implement](../gm-design-implement/SKILL.md).

## Glass or flat

Read [glass-or-flat.md](references/glass-or-flat.md) before you choose the look of a part. Glass is for what you press
and what floats: buttons, calls to action, cards that open something, sheets and menus. Flat is for what you read or
type into: information, lists, rows, labels, input boxes, chat bubbles. Glass never sits on glass, and a flat area
inside glass stays flat.

## Creator rules for app UI

- One accent per context; chat is blue (preference `context-accent-colour`). It supersedes older artboards that show
  green or purple chat; show states by shape, icon or opacity.
- Play view hides all chrome except the glass Menu orb top right, plus Back top left on every game screen but the title
  and live play (core #688; preference `back-on-every-screen`). The game menu always has Leave game, an icon button. Never add chrome there; a game's HUD layout depends on those zones (gm-ui-hud).
- Never hide, remove or move a functional control (menu, pause, back) as a visual fix without the creator's request or a
  decision card (preference `preserve-functional-controls`).
- On-screen game controls are the host overlay and always icons (preferences `controller-icons`, `controller-layer`).
- No buttons, toggles, badges or accessible labels for AI-generated assets in app screens (preferences
  `ai-asset-controls`, `ai-asset-markers`, 2026-12-01); the metadata still records it.
- No licence label on asset tiles or rows (catalogue, editor drawer, picks, New Game assets, sound rows, review and
  selection windows) or on an asset's own page; preference `asset-licence-labels`, 2026-12-20. The licence stays in the
  asset data; only a map for reference alone says so on its page.
- Every asset view is the shared `AssetBrowser` and follows Kevin's 2026-12-21 rules: rows fill the width, never a fixed
  column count (`asset-view-columns`); filter and sort are separate controls with the same choices at every size
  (`asset-filter-sort`); a picture goes into a category or opens an asset, the corner button reviews either, and bulk
  select turns the corners into checkboxes that work across categories (`asset-open-review-bulk`); in it, one control
  selects a whole album, category or filtered list (`asset-select-all`); colour marks
  only a chosen thumb (`asset-selection-thumbs`); the rating totals open a list to edit them (`asset-ratings-list`);
  audio without a cover gets a varied gradient design (`asset-audio-art`).
- Icons in circle buttons are always centred (Kevin, 2026-12-08), by construction: use `GlassOrb` (or a class listed in
  `components/glass/circle-button.css`) with an SVG icon, never a text glyph or a per-icon nudge. Off-centre artwork is
  fixed in its icon set; `vitest run e2e/icon-centring.test.ts` in `apps/web` fails past 1 px at 1x or 2x.
- Icon buttons carry no visible label (words in `aria-label`); no taglines, captions or helper sentences.
- Never stretch an image: the rule and its gate are in gm-ui-hud's image-distortion reference.
- The edit page always shows the live playable game with the game-agent chat prominent and the one- and two-way voice
  buttons; game-specific editors appear only when the game has them (Kevin, 2026-11-19).
- Dark mode only, over the glassy colourful glow background, never flat black (Kevin, 2026-11-27).
- Every chat input imports the one aiur composer (upload, text, tap-to-dictate mic, two-way voice, send); never a local
  copy (Kevin, 2026-11-19). Voice is offered wherever text is typed but is never the only route (spec v0.4), and
  every spoken agent reply shows matching on-screen text (spec v0.4).
- Placeholder-to-live and sheet transitions keep the live layer rendered underneath (gm-ui-hud's menus-and-motion).
- Failure shows a plain-language message with a report action and a safe next step, and the last working release stays
  playable (spec v0.4).
- Build progress shows a short name, summary, bar, human stage and an ETA only when it can be estimated; never raw agent
  logs or invented countdowns (spec v0.4).

## Verify

Capture the changed screen at 390×844, 844×390, 820×1180, 1180×820 and desktop with the app's Playwright setup, and put
each capture beside its artboard at the same size; any visible deviation is a defect. Record the side-by-side images and
the deviations you fixed under `## Local tests`. For a registered app screen, `gm design app-build` followed by
`gm design parity --app --screen <id>` adds a comparison; see `apps/web/design-parity/README.md`. A board port must
pass `gm design compare` ([design-port.md](../gm-core/references/design-port.md)).
Check keyboard focus order and a visible focus style on every new control, and that it works with a controller
(confirm/back, on-screen text entry without a physical keyboard; spec v0.4). When a real device or build is unavailable,
record the exact post-deploy check instead of claiming it ran. App deploys are capped (Netlify, once an hour, never
23:00–05:00 Pacific); merging is not a deploy, and the Executor deploys.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § UI design and app screens](../gm-core/references/external-resources.md#ui-design-and-app-screens).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
