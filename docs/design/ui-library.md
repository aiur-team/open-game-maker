# UI library

Every button, card, panel, modal, form control, progress bar, chip, tab, list row and toast in OGM comes from one
library: `apps/web/src/components/glass` (import from `../components/glass`), built on the OGM Glass tokens
(`docs/design/ogm-glass/tokens.json`, generated into `apps/web/src/glass-tokens.css` and
`apps/web/public/glass-pointer-tokens.css`). A look change is made once, in the tokens or the component, and every
screen picks it up.

The host's framework-free Glass components live in `packages/host/src/components/glass/` and appear in the same catalogue.

**A button, card, modal, form control or progress bar is never styled on a screen.** A screen stylesheet only lays
components out (grid, gap, position). When the approved design shows a part or variant the library lacks, copy the
design's CSS into the library to the library (component, CSS, a row in
[ogm-glass/components.md](ogm-glass/components.md), an entry in the catalogue) in the same PR.

## Find a component

Open the catalogue at **`/settings/tools/ui`** (admin and maintainer accounts). Each collection has a stable link to paste into a
ticket or chat: `/settings/tools/ui#buttons`, `#cards`, `#modals`, `#forms`, `#progress`, `#navigation`, `#chat`, `#assets`,
`#new-game`, and `#editor`.
Each entry shows the component live over a colourful, a flat dark and a flat light backdrop, at phone or desktop width,
with its import line. Register new exports in the matching collection under `apps/web/src/routes/admin/ui/`.
`catalogue.tsx` lists all collection modules in display order. The catalogue tests check export coverage.

Try an animation slot of the editor in the shared asset browser at `/settings/tools/ui#asset-browser-slot`. Changes apply to the
example only.

## Rules (the catalogue repeats them per collection)

- Pill: `GlassButton`. Circle: `GlassOrb`. Icon-only controls need `aria-label`. Use `GlassPlayButton` for game launch, including the wide ▶ Play pill in Run Options and the Games spotlight. Use one primary role colour per view and the light pill for the passkey option.
- A surface that groups content: `GlassPane`; a picture card: `GlassCover`.
- A blocking question: `GlassDialog`; a panel over the screen: `GlassSheet`; a list of actions: `GlassMenu` +
  `GlassMenuItem`.
- Fields: `GlassField` + `GlassInput`/`GlassTextarea`; 2–4 choices `GlassSegmented`, more `GlassSelect`; a live setting
  `GlassSwitch`, items saved later `GlassCheckbox`; a range `GlassSlider`; one number for each level, lap or wave
  `GlassCurve`; the columns of a table `GlassColumns`.
- Progress: `GlassProgress`; a state word: `GlassStatus`; a label: `GlassTag`; a toast: `GlassToast`.
- Lists: `GlassRow`; members and invitations: `GlassUserList` + `GlassUserRow`; sections of one screen: `GlassSegmented`.
- Use `Icon name="edit"` for every pencil. Every Edit action is `GlassEditButton`, the yellow create-tone circle (#3406), or with `wide` the filled yellow pill beside Play on the opened game. See `/settings/tools/ui#edit-icon`.
- **Glass or flat.** Chrome is glass (controls, navigation, floating buttons, panels). Content is flat
  (chat bubbles, list content, text blocks, pictures): solid fill, no rim, gloss or blur. `GlassChatMessage` is flat.
  Every input box is flat too, the composer included.
- One glass recipe for every shape (circle, pill, panel): frosted fill, a 1 px edge, light at the top and bottom with
  dark thin sides (`component.rim`, #5022), and no wide shine. Inactive controls are glass; the active one is solid (accent fill).

## Deprecated

- `components/Pill` → `GlassTag`.
- `.glass-control` (`components/glass-controls.css`) → `GlassOrb`. Its edge already reads `component.rim`.
- A raw `<button>`, `<input>`, `<select>` or `role="progressbar"` styled by a screen stylesheet.

## The gate

CI's `UI library gate` step (`node apps/web/tools/ui-lint.mjs`, core #2424) reads `apps/web/src` (TSX, CSS),
`apps/site/src` and the game host overlay `packages/host/src` (the menu orb, pause and controls drawn over every game;
a game's own UI uses its game kit instead). It fails a PR that adds, outside the library and the token files:

- a raw colour (`#hex`, `rgb()`, `hsl()`, `oklch()`…): use a token (`var(--…)`);
- a `box-shadow` or `backdrop-filter` recipe: glass depth and blur come from the library;
- a raw `<button>`, `<input>`, `<select>`, dialog, progress bar, tab, switch, toast or `Pill`.

Violations that predate the gate are counted per file in `apps/web/tools/ui-lint-baseline.json`. A file may not go over
its count, and the baseline may only shrink: after moving a screen onto the library, run
`node apps/web/tools/ui-lint.mjs --update` and commit the lower counts. The check refuses a raised count, so the fix for
a red gate is always the library, never the baseline.

A UI PR's review card (`assets-local/review/pr-looks/<…>/card.json`) carries `"ui_library"`: the output of
`node apps/web/tools/ui-lint.mjs --card origin/main` (the catalogue components the change uses, and any style it adds
outside the library). The review page shows the components and flags a card whose PR adds styles outside the library.

## Where the old markup is

`docs/design/ui-library-audit.md` lists every remaining raw element by file and line; regenerate it with
`node apps/web/tools/ui-audit.mjs`. Moving them onto the library is core #2423.
