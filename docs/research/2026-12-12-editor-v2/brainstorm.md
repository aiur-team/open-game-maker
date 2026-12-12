# Editor v2: per-game nav, catalogue-driven placement, map scenes into the dungeon pool

Date: 2026-12-12. Status: brainstorm (requirements). Next: a Claude Design pass on the canvas "OGM app: full UX"
(new page "Editor v2"), then Kevin's approval, then implementation tickets. Codex keeps implementing the approved v1
editor (core #2525, #2544, #2546, #2487, #2486, #2607) meanwhile; v2 is the next iteration, not a replacement of
in-flight work.

## Kevin's ask (2026-12-12, voice, verbatim)

> one area that i want to improve is the editor itself. the claude design is a little hand wavey about flow. some
> criteria: There's always the chat pinned at the bottom in case they just want to say what they want. We should
> utilize top nav, bottom nav, and left or right navs, depending on the context. Though I don't think we should show
> all four at once. I think the left and right nav on vertical should probably be one at a time, with the ability to
> press a button to expand and collapse on any of the navs. I'm also not actually entirely sure that we need both the
> left and right nav, but if we end up needing the space, I want that logic. […] The main options on whatever nav we
> decide will change per game. We'll use Goblin Cellar as an example because both an arena top level category and a
> map making top level category […] items that can be part of the arena. Each should have a line art icon. And once I
> choose, that should change the subcategories. Generally, the user experience should work similarly to the catalog.
> And when selecting assets, it should be literally the catalog. For example, if I go to Arena, the subcategories
> should be something like monsters, items, environment, where I can then select from the assets that are already
> approved in the game for those categories and drag and drop them to place them in the arena. The map editor should
> include environment options, the ability to drag and drop. Environment can be subcategorized in both places for
> things like walls and different categories of set dressing items. For map editor, though, I could imagine maybe a
> settings tab. Maybe it's for both of them, where the relevant context changes the settings options. […] The
> brainstorm or ticket needs to also include all of the specifics for all of the games that exist, keeping in mind
> […] the map editor, allowing the user to create scenes that get fed into the algorithm and placed randomly
> throughout the dungeon.

## What v1 has (the approved canvas, wave 3 export, `docs/design/ux-canvas/`)

- **Editor / EditorLandscape / EditorDesktop:** top bar (Games back, Play/Edit mode switch, Minerals/Gas chip, menu
  orb with badge), a permanent left tool rail (Select, Place, Paint terrain, Erase, Undo, Tools), a bottom asset strip
  (Scenes, Forest tiles, Meadow, Cave, Tavern + Search assets), the composer bar.
- **EditorPicks / Arena / Visuals:** a fixed category rail (Map, Arena, Visuals, Tuning, Audio, Characters) the same
  for every game, and a sheet per category (Map: Type/Set/Tags chips + grid + Undo/Save map; Arena: spawn palette,
  count, Near/Ring placement, Enemy AI, hero class, weapon, combat sliders, Revert/Save as default).
- **PicksTabs / PanelDrawer:** an unresolved open choice (picks as bottom tabs or a side drawer).
- **ABEditorPicks:** the one asset browser (core #2538) hosted in the editor.

Where it is hand-wavy (Kevin's word): the category rail is generic rather than per game; the tool rail, asset strip,
category rail and sheet all compete for the same edges; the map sheet is a separate picker, not the catalogue; there is
no flow from a saved map scene to the game; how each nav behaves per orientation, and how panels collapse, is not drawn.

## Product decisions (v2)

### 1. Nav model: four slots, never all four at once

Slots: **Top** (editor bar), **Bottom** (category drawer), **Left** and **Right** (side panels). The pinned chat
is not a nav: it is always there, under everything (section 2).

| Context | Top | Bottom | Left | Right |
|---|---|---|---|---|
| Phone portrait (390×844) | editor bar + top-level category icons | subcategory chips + catalogue tray (drawer, 3 heights: closed / tray / half) | one side panel at a time, closed by default | (same slot as left: only one side open) |
| Phone landscape (844×390) | slim editor bar, top-level icons in it | none (no vertical room) | subcategories + catalogue panel | Settings / inspector panel, only when opened; opening it collapses Left to its icon strip |
| Tablet / desktop (≥1024 wide) | editor bar + top-level category icons | none | subcategories + catalogue panel | Settings / inspector, opens on select or Settings |

Rules:
- **At most three navs visible**: top plus two others. Portrait never shows two side panels: opening one closes the
  other (Kevin: "one at a time").
- **Every nav collapses and expands** with one chevron button (line-art, 44 px target, label in `aria-label`). A
  collapsed side panel leaves a 48 px icon strip; a collapsed bottom drawer leaves only its chips row; a collapsed top
  bar leaves the mode switch and an expand orb. Collapsed state is remembered per game per device size.
- **When the second side appears (the "if we need the space" logic):** the right panel exists only for content that
  must sit beside the catalogue: the inspector for a selected entity, and the Settings tab. It opens when the user
  selects a placed entity or taps Settings, and only when the viewport is ≥ 800 px wide; below that, the same content
  shows in the bottom drawer instead. If a game declares no inspector fields and the user never opens Settings, the
  right panel never appears. So on phones in portrait there is effectively one side, and the design should prove that
  first.
- **The permanent tool rail retires.** Drag from the catalogue places; tapping a placed entity selects it and shows a
  small floating context bar on the canvas (move, rotate, duplicate, delete). Paint and erase appear only as a brush
  toggle inside subcategories that are paintable (floors, ground, water). Undo and Redo move to the top bar. This frees
  the left edge for the catalogue.

### 2. Chat pinned at the bottom

- The shared ChatComposer (core #2490, #2525: text, one-way and two-way voice, attach) is pinned along the bottom in
  every editor context, under the bottom drawer, always visible, never collapsible below its one-line bar.
- Selecting an asset or a placed entity offers the blue message icon (the #2538 selection bar) to attach it to the
  chat ("make these goblins faster"), so "just say what you want" works on what is selected.
- Tapping the bar expands the conversation as the existing half sheet (ChatA) over the canvas; the navs stay put.

### 3. Top-level categories are per game, each with a line-art icon

- A game declares its editor categories (id, label, line-art icon name, subcategories, settings fields) in its
  manifest; the host draws them. No game draws editor chrome. A game with one category shows no category icons (just
  its subcategories); a game with none shows play + chat only (the editor-mode baseline from 2026-11-19).
- Icons are line-art, one stroke weight, from the glass icon set; one accent colour for the active category (single
  accent rule); words only in `aria-label`.
- Choosing a category swaps the subcategory chips, catalogue-style: breadcrumbs `Arena › Monsters`, cards like the
  catalogue's (one card family, core #2844).

### 4. Asset selection IS the catalogue

- The subcategory leaf opens the one asset browser (core #2538/#2562, ABEditorPicks) scoped to the game's approved
  assets (core #2382 asset scope + the approved/thumbs-up state). Same cards, breadcrumbs, search and facets; no
  second picker.
- The last card of any leaf is "More from the catalogue", which opens the unscoped browser; a thumbs-up there adds the
  asset to the game's scope (#2538 flow 29) and makes it placeable.
- Drag a card onto the canvas to place it (touch: long-press then drag; tap-to-arm then tap-to-place as the
  accessible fallback). A ghost shows the snapped footprint and goes red where the game rejects placement.
- Subcategories can repeat across categories (Environment exists under Arena and Map); both read the same scoped data.

### 5. Settings tab, context-dependent

- Settings is the last chip in every category's subcategory row (cog icon), not a top-level category. Its contents
  depend on the category (and on the selected entity, when the inspector is open): Arena settings are the playtest
  rules and tunables; Map settings are the scene's metadata and pool rules. Revert and Save as default stay (DevPanelKit).
- Game-wide settings that belong to no category (difficulty presets, audio mix) sit under a game-declared "Tuning" or
  "Sound" category, never under the app's Settings.

### 6. Map editor: scenes into the random pool

- A **scene** is a saved, named piece of map (room, set-dressing set, start area) built by drag and drop from the
  game's approved environment assets. Scenes list as chips in the Map category's "Scenes" subcategory with a + to make
  one (core #2607) and open/duplicate/delete.
- Map Settings for a scene: type (room, dressing set inside generated rooms, start area), size, exits/doors, theme or
  biome, floors it may appear on, **how often** (Rare / Sometimes / Often, default Sometimes), and **In the pool** on/off.
- Saving validates walkability and door connectivity (game-owned check). An invalid scene saves as a draft, shows why
  on its chip, and stays out of the pool until fixed.
- **Try it**: one button generates a run/floor that is forced to include the scene and drops the user into play there;
  returning to edit keeps the scene open. Saved heads reach the game through core #2486's scene-pool contract; the game
  owns validation, placement and weighting (og #1800).

### 7. Live edits and playtest

- Toggling Play/Edit keeps the same running game (core #2521, #2544). In edit, the simulation freezes but idle life
  continues (og #1808); placed entities spawn frozen and live, with no reload.
- Arena: Play starts combat with what is placed; Reset restores the authored layout (core #2487). The Play/Edit switch
  is the play button; there is no second one.
- Undo/Redo in the top bar cover placement, moves, deletes and settings changes as editor transactions; Undo after a
  save still works within the session; the scene's revision history (#1207) covers older states.

## Per-game spec

Games in `open-games/games/`: Goblin Cellar, Blobs VS Blocks, Dusk Helm, The House of Loki, RestoreBound.

### Goblin Cellar (3D iso, Kenney low poly; og #1800, #1801, #1808, #1731, #1777)

| Top-level (icon) | Subcategories | Settings tab |
|---|---|---|
| **Arena** (`swords-crossed`) | Monsters (Goblin Scout, Brute, Chief; boss), Items (potion, coin, chest, crate, crate-bottles, key; items live in Arena per Kevin), Environment (Walls, Set dressing: torches, pillars, rocks, tables, chairs, pots), Mechanics (spike traps, saw, lever/plate gate, bridges) | Enemy AI on/off, enemy count and Near/Ring placement for quick spawn, hero health/god mode, attack tunables (damage, hit-stop, knockback, fire duration), boss shield window and hits (open decisions boss-shield-*), Reset layout, Save layout |
| **Map** (`map-folded`) | Scenes (+ New scene), Floors & walls (floor, wall, dig a hole, start stairs; paintable), Set dressing: Cave (boulders, standing stones, mushrooms), Crypt (gravestones, iron fence), Mine (rails, carts, timber, ore), Decor; Mechanics; Interactables (crate, crate-bottles only) | Scene type (room / dressing set / start area), size, exits, theme (cave, crypt, mine; start-area biome: forest, island, desert, swamp, snow, graveyard from #1731), floors 1–9, how often, In the pool, Try it; with no scene open: Floors count (`editor.floors`) and floor being viewed |

Never offered (Kevin's rejections, #1777): depth-halls banners/pillars set, interact-treasure, interact-trader,
other breakables (barrel, strong/item crates). The scope filter must hide them, not just sort them last.

### Blobs VS Blocks (3D iso puzzle; palette arena/props/trees/rocks/ground/light, audio panel)

| Top-level (icon) | Subcategories | Settings tab |
|---|---|---|
| **Stage** (`mountain`) | Seats (seat anchors), Props (lantern, mushroom), Trees (pine, bush, shrub, grass), Rocks, Ground (grass, path, water; paintable), Light | Light preset and time of day, camera framing check (board never covered, board-max-size rule), Reset stage |
| **Sound** (`music-note`) | Menu track, Match track, Battle playlist (six tracks, decision audio-battle-playlist) | Volume per bus |

No Arena or Map: a match board is not placeable. The anime-battle redesign (og #1253, #1854) may replace the forest
stage; Stage then holds whatever that design's backdrop pieces are (open question 7).

### Dusk Helm (2D iso pixel, SmallScaleInt HD; scenes `goblin-cave`, `rocky-cliffs`; og #1861, #1204, #994, #1797)

| Top-level (icon) | Subcategories | Settings tab |
|---|---|---|
| **Arena** (`swords-crossed`) | Monsters (goblins, skeletons, fields wildlife, elites, mini-boss, final boss), Heroes (Warrior, Wizard, Ranger and their looks), Items (weapons and props from the #994 item library, rarity tiers; potions), Environment (cliffs, ruins, foliage, set dressing) | Weapon swap, class, combat tunables (move/roll speed, attack and hurt durations, input buffer), status effects (poison, burn, slow), knockback, Enemy AI, Reset |
| **Map** (`map-folded`) | Scenes (goblin-cave, rocky-cliffs, + New scene), Ground & cliffs (granite, sandstone, slate, turf), Walls & ruins, Trees & foliage, Set dressing, Camps | Area type (town, fields, forest, cave, crypt), size, exits to neighbouring areas (#1869 streaming), how often, In the pool, Try it |
| **Visuals** (`sun`) | Lighting (HD-2D, crisp normals option C, #1797), Effects (particles, light, blur, #1807), Finish | SAVED/NOW compare, Revert, Save as default |

Characters stay SmallScaleInt HD sprites (never generated); the scope filter enforces it.

### The House of Loki (GBA ROM; editorPanels `tuning`; og #1274)

| Top-level (icon) | Subcategories | Settings tab |
|---|---|---|
| **Tuning** (`sliders`) | none: one category, so no category icons and no catalogue | difficulty, start floor, auto-aim, god mode, max stats, bosses only, music and SFX volume; New run, Clear save |

Nothing is placeable (a ROM). The right/bottom panel holds the controls directly.

### RestoreBound (Kaboom.js import; no editor declarations; og #1821, #1844)

No categories today: play + chat only, no category nav. Edits go through chat. A later ticket may add a Tuning
category (battle speed, text speed); not in this pass.

## Flows

**Place a monster in the arena (Goblin Cellar, phone portrait)**
1. Game is playing; tap Edit in the top bar. The game freezes with idle life (og #1808).
2. Tap the Arena icon (crossed swords). The bottom drawer opens at tray height: chips Monsters · Items · Environment ·
   Mechanics · Settings, Monsters selected.
3. The catalogue tray shows the game's approved monsters as catalogue cards. Long-press Goblin Brute, drag onto the
   floor; the ghost snaps to the grid and turns red on walls.
4. Release: the brute appears frozen, idling. A context bar floats above it (move, rotate, duplicate, delete).
5. Tap Play (mode switch). The brute attacks; the user fights. Tap Edit, then Settings › Reset layout to restore.

**Build a map scene and add it to the pool**
1. Edit › Map (folded map icon) › Scenes › +. A blank scene opens on the canvas; the name field takes focus.
2. Floors & walls: paint floor with the brush toggle, drag walls and a doorway. Set dressing › Crypt: drag gravestones
   and the iron fence.
3. Settings: type Room, theme Crypt, floors 2–3, how often Sometimes, In the pool on. Save.
4. Validation passes; the chip shows a pool dot. (If it fails: the chip shows a warning and the reason; the scene is
   saved as a draft and stays out of the pool.)
5. Try it: a floor generates that includes the scene; the user plays it; Edit returns to the scene.

**Playtest anything:** the Play/Edit switch is the only play control; it keeps the session, never reloads.

**Undo:** top-bar Undo/Redo step through this session's edits; Scenes › a scene › History restores an older saved
revision (#1207).

**Say it instead:** at any point, type or speak into the pinned chat; with an entity selected, the message icon
attaches it.

## Approaches considered

- **A. Category-first (recommended):** per-game top-level categories, catalogue as the picker, tools only in context.
  Matches Kevin's words directly and reuses the asset browser.
- **B. Tool-first (v1):** a permanent rail of Select/Place/Paint/Erase with a generic picker. Familiar from engine
  editors, but generic across games and it spends an edge on tools that drag-and-drop already covers.
- **C. Chat-first (inversion):** no editor navs, everything said to the chat with catalogue items attached. Cheapest,
  but loses the direct "knobs and dials" control Kevin wants from edit mode. Kept as the fallback for games without
  categories (RestoreBound).

## Open questions (each with the default that ships if unanswered)

1. **Do we need both side panels?** Default: design phones with one side only; the right panel exists only ≥ 800 px
   wide, for the inspector and Settings. The design pass proceeds with this.
2. **Where do top-level categories sit in phone landscape?** Default: in the slim top bar as icons (not a left rail),
   so the left panel is the catalogue. Proceeds.
3. **Does the tool rail retire?** Default: yes; drag places, tap selects with a context bar, brush toggle only in
   paintable subcategories, Undo/Redo in the top bar. Proceeds; v1 keeps its rail.
4. **Settings as a chip or a top-level?** Default: last chip in each category's row, contents by context. Proceeds.
5. **Do Arena layouts persist into real runs?** Default: no; Arena is a sandbox; "Save layout" keeps named test
   layouts. Only Map scenes change runs. Proceeds.
6. **Pool weight control.** Default: Rare / Sometimes / Often (Sometimes). Proceeds.
7. **Blobs stage after the anime redesign.** Default: Stage category stays; its subcategories follow whatever the
   approved battle backdrop is made of. Design shows the current forest stage.
8. **Dusk Helm hold.** Default: include it in the design (its arena and map tickets are open); implementation follows
   its priority.
9. **Long-press vs tap-to-arm for placement on touch.** Default: both (long-press drag; tap card then tap canvas).

## Reuse and v1

- Stays v1 and keeps shipping: core #2525 (asset strip, composer bar), #2544 (editor chrome), #2546 (Edit page
  parity), #2487 (arena placement and playtest), #2486 (scene pool contract, 3D assets), #2607 (New scene), #1525
  (animation/music picker), #2490 (pinned chat). v2 builds on their contracts and components, not their layout.
- Reused in v2: the one asset browser (#2538/#2562) and catalogue card family (#2844), per-game asset scope (#2382),
  ChatComposer and conversation sheet (#2490, #2525), the live mode bridge (#2521) and edit-freeze (og #1808), arena
  Play/Reset (#2487), scene documents, revisions and pool contract (#1207, #1209, #1212, #2486, #2607), DevPanelKit
  controls (Revert / Save as default), glass tokens and icons.
- New in v2: per-game category declarations with icons and settings fields, the nav slot rules and collapse, catalogue
  drag-and-drop placement, the context bar, scene pool settings and Try it.
- Retired in v2 (after Kevin approves): the fixed category rail, the permanent tool rail, the separate map picker sheet,
  the PicksTabs/PanelDrawer open choice (answered by the nav table).

## Design pass acceptance

Artboards on a new canvas page "Editor v2", built from the approved glass components (no off-design mocks), using
each game's real approved assets:
- Per game with categories (Goblin Cellar, Blobs, Dusk Helm, House of Loki): the editor at phone portrait, phone
  landscape and desktop, one category open, catalogue showing real scoped assets.
- Goblin Cellar flows as artboard sequences: place a monster in the arena; build a scene and add it to the pool
  (incl. the invalid-scene chip); Try it; Arena Settings; Map Settings.
- Nav states: each nav collapsed and expanded in each context; portrait with the side panel open (bottom drawer
  closed) to show "one at a time"; desktop with inspector open (three navs, never four).
- RestoreBound: play + chat only, to show a game with no categories.
- A note per artboard of which v1 component it reuses.
