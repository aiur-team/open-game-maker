# Canvas components vs the UI library

The canvas's system pages (`project/Components.dc.html`, `CatKit.dc.html`, `DevPanelKit.dc.html`, `Tokens.dc.html`,
`project/glass.css`) set against the UI library in `apps/web/src/components/glass` (catalogue at `/admin/ui`, notes
in `docs/design/ui-library.md`; #2423, #2458), core main f75469f5b, 2026-12-11.

Status: **both-match** (same component, no visible difference in the dark theme), **both-differ** (both have it, but they
look or behave differently), **canvas-only**, **library-only**. Pick: `canvas` or `library` with a reason, or `kevin`.
Each `kevin` row has a side-by-side still (canvas | library, same size and states, dark theme) at
`assets-local/review/ui-library-picks/<component>.png` on the host.

Whichever side wins, the goal is one style: the same tokens, radii, rim, type scale and states. The library already
reads its colours from `glass-tokens.css`, which follows the canvas's Tokens page, so most differences are in rim,
states and chat.

These rows compare the canvas sections with the library specimens rendered from the `~/ogm-stack` web build (c911901e7).
They are not a full pixel review of every state.

| component | in canvas | in library | status | notes | pick |
|---|---|---|---|---|---|
| Orb (icon button) | Components: Orbs | `GlassOrb`, `circle-button.css` | both-differ | the library has pressed, disabled and busy states and the #2422 rim; the canvas shows rest only | library: holds Kevin's later rim and state decisions |
| Pill button | Components: Pills | `GlassButton` | both-differ | same shapes. The library adds loading and disabled states and the #2422 rim. | library: same reason |
| Status pill | Components: Status | `GlassStatus` | both-match | one colour per meaning, as in Tokens | library |
| Tag | Components: Pills | `GlassTag` | both-match | — | library |
| Section label + count | Components: Work row | `GlassRow` header | both-match | — | library |
| Resource chip | Components: Resource meters | `GlassResourceChip` | both-match | Minerals and Gas | library |
| Resource meter | Components: Resource meters | `GlassResourceMeter` | both-match | — | library |
| Activity banner (top corner) | Components: Top corner and activity banner | `GlassActivityBanner` | both-differ | the canvas banner is a wide glass strip with a progress line; the library is a compact pill | kevin: `activity-banner.png` |
| Work / activity row | Components: Work row and review card | `GlassActivityRow` | both-match | — | library |
| Review card | Components: Work row and review card | `GlassPictureChoice` + `GlassNoteField` | both-differ | the library card takes the note field from #2478 | library: carries #2478 |
| Field / input | Components: Forms | `GlassField`, `GlassInput` | both-match | — | library |
| Note field | Components: Forms | `GlassNoteField` | both-differ | the library field is #2478's (note, re-review tick, mic) | library: later decision |
| Checkbox | Components: Forms | `GlassCheckbox` | both-match | — | library |
| Switch | Components: Forms | `GlassSwitch` | both-match | — | library |
| Segmented control | Components: Forms | `GlassSegmented` | both-match | Play / Edit uses it | library |
| Slider | DevPanelKit: Controls | `GlassSlider` | both-differ | the canvas slider has a reset dot when changed from default; the library has none | canvas: the reset dot is needed by dev panels |
| Chat message | Components: Chat surfaces | `GlassChatMessage` | both-differ | the canvas uses glass bubbles; the library is flat with one blue accent | library: Kevin's single-accent chat rule (11-27) |
| Composer | Components: Chat surfaces | `GlassComposerChrome` | both-differ | same parts (attach, field, mic, send); the library follows the aiur composer layout | library: one chat composer rule (11-19) |
| Chat step line | Components: Chat surfaces | — | canvas-only | "Placing tree clusters" progress lines inside chat | canvas |
| Game cover | Components: Game cards and choice tiles | `GlassCover` | both-differ | the canvas cover has a title band and tags; the library cover is art plus a badge | kevin: `game-cover.png` |
| Option tile | Components: choice tiles; CatKit: Question tile | `GlassOption` | both-match | New Game genre grid | library |
| Choice / picture choice | Components: choice tiles | `GlassChoice`, `GlassPictureChoice` | both-match | — | library |
| Menu sheet + rows | Components: Menu sheet rows | `GlassSheet`, `GlassMenu`, `GlassMenuItem` | both-differ | the canvas rows are tall with icon tiles; the library rows are compact list items | kevin: `menu-rows.png` |
| Toast | Components: Toast and empty state | `GlassToast` | both-differ | the canvas toast is a centred pill with an icon; the library toast is a full-width bar with an action | kevin: `toast.png` |
| Empty state | Components: Toast and empty state | — | canvas-only | icon, one line, one action | canvas |
| Progress | Components: Work row | `GlassProgress` | both-match | — | library |
| Pane / glass surface | Tokens: Glass recipes | `Glass`, `GlassPane`, `glass.css` | both-differ | the library rim is #2422's | library |
| Media (image/video/audio) | Components: Game cards | `GlassMedia` | both-match | — | library |
| Asset flag | CatKit (and CatFlag) | `GlassAssetFlag` | both-match | built from CatFlag | library |
| Catalogue tile | CatKit: Catalogue tile | `Catalogue.tsx`, `catalogue.css` | both-match | built from CatKit | library |
| Licence badges | CatKit: Licence badges | `catalogue/preview-license.css` | both-match | — | library |
| Used-in count pill | CatKit: Used-in count pill | `Catalogue.tsx` | both-match | hidden at 0 | library |
| Want / don't want buttons | CatKit: Want / don't want | — (local in `routes/new/SoundStep.tsx`) | canvas-only | prod draws them inside the route | canvas: move into the library |
| Adjust tile | CatKit: Adjust tile | — (local `routes/new/AdjustAssetGrid.tsx`) | canvas-only | same | canvas: move into the library |
| Drill count tally | CatKit: Drill count | — (local in `routes/new`) | canvas-only | same | canvas: move into the library |
| Step dots | CatKit: Step dots | — (local in `NewGameScreen.tsx`) | canvas-only | same | canvas: move into the library |
| Summary rows | CatKit: Summary rows | — (local `AdjustSummary.tsx`) | canvas-only | same | canvas: move into the library |
| Font preview card, font tile | CatKit: Font preview card, Font tile | — (local `FontsStep.tsx`) | canvas-only | same | canvas: move into the library |
| Dev panel controls (grouped, reset dots) | DevPanelKit: Controls | — (`features/editor/DevPanelControls.tsx`) | canvas-only | in features/editor, not the library; still the cream paper look | canvas |
| Dev panel save / revert | DevPanelKit: Panel | — (`features/editor/DevPanel.tsx`) | canvas-only | same | canvas |
| Editor picks rail | DevPanelKit: Editor picks | — (`features/editor/panel-navigation.ts`) | canvas-only | each game declares its set | canvas |
| Dialog | — | `GlassDialog` | library-only | modal confirm | library |
| Select | — | `GlassSelect` | library-only | — | library |
| Textarea | — | `GlassTextarea` | library-only | — | library |
| Legacy `Pill` | — | `components/Pill.tsx` | library-only | ui-library.md maps it to `GlassTag` | neither: migrate to `GlassTag` |
| `.glass-control(s)` class | — | `components/glass-controls.css` | library-only | ui-library.md maps it to `GlassOrb`; GamesScreen still uses it | neither: migrate to `GlassOrb` |
| Tokens: ground, ink, action colours, resources, work colours | Tokens | `glass-tokens.css` | both-match | the library tokens follow the canvas page | library (same values) |
| Tokens: type (Fredoka display, Nunito body) | Tokens | `glass-tokens.css` | both-match | — | library |
| Tokens: radius, size, motion | Tokens | `glass-tokens.css` | both-match | — | library |

## Canvas-only

Chat step line, empty state. Plus the New Game parts that prod draws locally in `routes/new`: want / don't want, adjust
tile, drill tally, step dots, summary rows, font preview card and font tile. Plus the DevPanelKit controls, save / revert
and the picks rail, which live in `features/editor` with the old paper look.

## Library-only

`GlassDialog`, `GlassSelect`, `GlassTextarea`, and the legacy `Pill` and `.glass-control(s)` class, which ui-library.md already marks for migration to `GlassTag` and
`GlassOrb`.
