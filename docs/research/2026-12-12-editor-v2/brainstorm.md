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

Kevin's follow-up (2026-12-12, verbatim): "we also need standardized editor controls in one nav, maybe side. select,
hand, trash, edit. include in review cards the hierarchy of categories for each buttons and settings. brainstorm all
nav bar options for all games". And: "make top level line art default only until a better more relevant in game
screenshot is added for it".

Slots: **Top** (editor bar + category nav), **Left** (standard tool nav), **Bottom** (subcategories + catalogue
drawer), **Right** (catalogue / properties panel on wide screens). The pinned chat is not a nav: it is always there,
under everything (section 2).

| Context | Top | Left | Bottom | Right |
|---|---|---|---|---|
| Phone portrait (390×844) | editor bar; category nav as a second row | tool nav (slim, 52 px) | subcategory chips + catalogue tray; Edit properties and Settings open here | never |
| Phone landscape (844×390) | one slim row: bar + category icons | tool nav | never (no vertical room) | subcategories + catalogue, or properties/Settings in its place |
| Tablet / desktop (≥1024 wide) | bar + category nav | tool nav | never | subcategories + catalogue (top) and properties/Settings (below it, or as a tab when short) |

Rules:
- **At most three navs visible**, always Top + Left + one of Bottom/Right. Portrait uses Bottom, landscape and desktop
  use Right; a context never shows both, so all four never appear. That is the "one side at a time" logic: the tool nav
  owns the left edge everywhere, and the catalogue moves between bottom (portrait) and right (landscape, desktop).
- **Every nav collapses and expands** with one chevron (line-art, 44 px target, `aria-label` words):
  - Tool nav collapses to one orb showing the active tool's icon; tapping the orb re-expands it. In portrait it
    auto-collapses while the user drags from the catalogue, so the drop area is free.
  - Category nav collapses to the active category's tile; tapping it re-expands the row.
  - Bottom drawer has three heights: chips only / tray / half sheet; swipe or chevron.
  - Right panel collapses to a 48 px strip of its subcategory icons.
  - Collapsed state is remembered per game per device size.

### 1a. The standard tool nav (same in every game)

Four tools, in this order, one active at a time, icons only (words in `aria-label`):

1. **Select** (`cursor-arrow`): tap a placed entity to select it (handles for move and rotate on the canvas); drag on
   empty ground for a box select. Default tool.
2. **Hand** (`hand`): pan and zoom the canvas (one-finger drag, pinch); taps never change anything. On desktop, Space
   held is a temporary Hand.
3. **Trash** (`trash`): tap entities to delete them; drag a selection onto the Trash button to delete it. Undo restores.
4. **Edit** (`pencil-square`): tap an entity to open its properties (the inspector) in the bottom drawer (portrait) or
   right panel (landscape, desktop). With one entity already selected, pressing Edit opens it at once.

Placement is not a tool: dragging a catalogue card onto the canvas places it whatever tool is active, then Select
becomes active on the new entity. Paintable subcategories (floors, ground, water) add a brush toggle in their chip row,
not in the tool nav. Undo/Redo live in the top bar, not the tool nav. Games without placeable content (House of Loki,
RestoreBound) show no tool nav.

Alternatives considered for the tool nav:
- *Right side:* rejected; the right edge is where the catalogue and properties land on wide screens, and thumbs reach
  the drawer from the bottom on phones anyway. Left also matches v1's rail position, so muscle memory carries over.
- *Bottom row above the chat:* rejected; it fights the catalogue drawer and the chat for the thumb zone in portrait.
- *Floating context bar on selection only (my first draft):* rejected by Kevin; tools must be standard and always
  findable.
- *Keep v1's six tools (Select, Place, Paint, Erase, Undo, Tools):* rejected; Place is drag, Paint is per subcategory,
  Erase is Trash, Undo is in the top bar, "Tools" was a catch-all.

### 1b. Category nav (per game) and its tiles

- Top-level categories sit in the top nav as tiles. A tile shows a **relevant in-game screenshot** when the game
  supplies one (e.g. a still of the Goblin Cellar arena with goblins); **line art is only the default** until that
  screenshot exists. The design pass draws both states.
- Alternatives considered: *left rail of categories* (v1's EditorPicks): rejected, the left edge is the tool nav;
  *categories as the first level of the bottom drawer*: rejected, it hides the top level behind a drawer and costs a
  tap on every switch; *category tabs in the right panel*: works on desktop only, so it would split behaviour by size.

### 2. Chat pinned at the bottom

- The shared ChatComposer (core #2490, #2525: text, one-way and two-way voice, attach) is pinned along the bottom in
  every editor context, under the bottom drawer, always visible, never collapsible below its one-line bar.
- Selecting an asset or a placed entity offers the blue message icon (the #2538 selection bar) to attach it to the
  chat ("make these goblins faster"), so "just say what you want" works on what is selected.
- Tapping the bar expands the conversation as the existing half sheet (ChatA) over the canvas; the navs stay put.

### 3. Top-level categories are per game (screenshot tile, line-art fallback)

- A game declares its editor categories (id, label, line-art icon name, optional in-game screenshot,
  subcategories, settings fields) in its manifest; the host draws them. No game draws editor chrome. A game with one
  category shows no category nav (just its subcategories); a game with none shows play + chat only (the editor-mode
  baseline from 2026-11-19).
- Tiles use the screenshot when present, else the line-art icon (one stroke weight, glass icon set); one accent colour
  for the active category (single accent rule); words only in `aria-label`.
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

## Per-game nav hierarchy

Games in `open-games/games/` (all five): Goblin Cellar, Blobs VS Blocks, Dusk Helm, The House of Loki, RestoreBound.
Each outline is written to be shown as-is on a review card. Notation: `[icon]` is the line-art fallback; a tile shows
an in-game screenshot instead when the game has one. `›` chips are subcategories; `·` lines are catalogue items or
filters; `⚙ Settings` is the last chip of each category.

### Shared by every game with an editor

```
Top nav
  Back to Games [chevron-left] · Play/Edit switch · Undo [undo] · Redo [redo] · Minerals/Gas chip · Menu orb (badge)
  Category nav (row 2 in portrait, inline in landscape/desktop): the game's categories below
Tool nav (left; hidden for games with nothing placeable)
  Select [cursor-arrow] · Hand [hand] · Trash [trash] · Edit [pencil-square] · collapse [chevron]
Bottom drawer (portrait) / Right panel (landscape, desktop)
  breadcrumb (Category › Subcategory) · search · facets · catalogue cards (game scope; last card: More from the catalogue)
  Edit properties of the selected entity · ⚙ Settings of the category
Pinned chat (every context): ChatComposer, attach selection
```

Alternatives considered for the top nav: *mode switch in the menu* (rejected: play-testing is the most frequent action);
*Undo/Redo in the tool nav* (rejected: they are not tools and must stay reachable when the tool nav is collapsed);
*resources chip hidden in edit* (rejected: edits cost Minerals/Gas when they go to agents via chat).

### Goblin Cellar (3D iso, Kenney low poly; og #1800, #1801, #1808, #1731, #1777)

```
Goblin Cellar
├─ Arena [swords-crossed]  (screenshot: arena room with goblins)
│  ├─ › Monsters
│  │    · Goblin Scout · Goblin Brute · Goblin Chief · Boss
│  │    filters: type (melee/ranged/boss) · floor it appears on
│  ├─ › Items
│  │    · Potion · Coin · Chest · Key · Crate · Crate with bottles
│  │    filters: pickup / breakable / container
│  ├─ › Environment
│  │    › Walls: wall · floor · doorway · dig a hole
│  │    › Set dressing: torch · pillar · rocks · table · chair · pot · boulders · standing stones · mushrooms
│  ├─ › Mechanics
│  │    · Spike trap · Spike block · Saw · Bomb · Lever · Pressure plate · Barred gate · Lock + key · Plank bridge
│  └─ ⚙ Settings
│       Enemy AI (on/off) · Quick spawn: count 1–5, placement Near/Ring · Hero: health, god mode
│       Combat: damage ×, hit-stop ms, knockback, fire duration · Boss: shield window, hits to break
│       Layout: Reset · Save layout · Load layout
│  Edit (entity): position, facing, enemy level, patrol on/off, drops
└─ Map [map-folded]  (screenshot: a generated floor from above)
   ├─ › Scenes
   │    · + New scene · saved scenes (pool dot / draft warning) · History per scene
   │    filters: type (room / dressing set / start area) · theme · in pool
   ├─ › Floors & walls  (brush toggle)
   │    · floor · wall · doorway · dig a hole · start stairs
   ├─ › Set dressing
   │    › Cave: boulders · standing stones · mushrooms
   │    › Crypt: gravestones · iron fence
   │    › Mine: rails · damaged rails · carts · timber poles · planks · crystals · ore rock · tools
   │    › Decor: torch · table · chair · pot · rocks
   ├─ › Mechanics  (same set as Arena)
   ├─ › Interactables
   │    · Crate · Crate with bottles
   ├─ › Start area  (outdoor scenes, og #1731)
   │    › Forest · Island · Desert · Swamp · Snowy pass · Graveyard: biome pieces · dungeon entrance · training dummy
   └─ ⚙ Settings
        Scene open: name · type · size · exits/doors · theme · floors 1–9 · how often (Rare/Sometimes/Often)
                    · In the pool · Validate · Try it
        No scene open: number of floors · floor shown · scene frequency overall
   Edit (entity): position, rotation, variant, breakable on/off
```

Never offered (#1777 rejections): depth-halls banners/pillars set, interact-treasure, interact-trader, barrels and
other breakables. The scope filter hides them.

Alternatives considered: *Items as its own top-level* (rejected by Kevin: items are part of the Arena); *Monsters as
a top-level* (rejected: monsters are only placed for testing in the Arena; real runs spawn them by the generator);
*a third "Start area" top-level* (rejected: a start area is a map scene with type Start area, same tools and pool);
*Sound/Visuals top-levels* (deferred: no tunable look or music controls in the game yet; music is decided by review).

### Blobs VS Blocks (3D iso puzzle; palette arena/props/trees/rocks/ground/light; audio panel)

```
Blobs VS Blocks
├─ Stage [mountain]  (screenshot: a match with the stage around the board)
│  ├─ › Seats  · seat anchors (one per player, up to 4)
│  ├─ › Props  · lantern · mushroom
│  ├─ › Trees  · pine · bush · shrub · grass
│  ├─ › Rocks  · rock variants
│  ├─ › Ground (brush toggle)  · grass · path · water
│  ├─ › Light  · presets
│  └─ ⚙ Settings
│       Light preset · time of day · camera framing check (board never covered) · Reset stage
│  Edit (entity): position, yaw (the game's gizmos: translate + rotateYaw)
├─ Rules [dice]  (screenshot: a mid-chain board)
│  ├─ › Modes  · Blobs · Blocks · Both
│  ├─ › Opponents  · CPU level · CPU board size
│  └─ ⚙ Settings
│       Drop speed · garbage on/off · hold slot on/off · countdown style
└─ Sound [music-note]
   ├─ › Menu track · › Match track · › Battle playlist (six tracks, rotate per battle)
   │    catalogue: the game's approved tracks (art + waveform, #2538)
   └─ ⚙ Settings  Music, SFX and voice volume
```

No Arena or Map: a match board is not placeable. Tool nav shows (Stage pieces are placeable); in Rules and Sound it
dims Select/Trash/Edit and keeps Hand.

Alternatives considered: *play + chat only* (the 11-19 baseline; rejected now that the stage has placeable pieces and an
audio panel exists); *Rules as Settings of Stage* (rejected: rules are not about the stage, and Kevin asks rule
questions often, e.g. Puyo garbage rules); *a Faces/Pieces category* (deferred: piece looks are review decisions, not
editor knobs, and the redesign is open).

### Dusk Helm (2D iso pixel, SmallScaleInt HD; scenes goblin-cave, rocky-cliffs; og #1861, #1204, #994, #1797, #1807)

```
Dusk Helm
├─ Arena [swords-crossed]  (screenshot: combat arena)
│  ├─ › Monsters  · goblins · skeletons · fields wildlife · elites · mini-boss · final boss
│  │    filters: area (fields, forest, cave, crypt) · stars (elite 1–3)
│  ├─ › Heroes  · Warrior (HD Knight, Barbarian, Nomad; Paladin at mastery 5) · Wizard · Ranger (Longbow, Barbarian archer, Bowman)
│  ├─ › Items  · weapons · armour · potions · throwables (item library, rarity tiers)
│  │    filters: rarity · class
│  ├─ › Environment  › Cliffs · Ruins · Foliage · Set dressing
│  └─ ⚙ Settings
│       Class · weapon swap · combat: move speed, roll speed, roll duration, attack/hurt duration, input buffer
│       Effects: poison, burn, slow (duration, stacks) · knockback · Enemy AI · Reset · Save layout
│  Edit (entity): position, facing, level, elite stars, abilities
├─ Map [map-folded]  (screenshot: goblin-cave scene)
│  ├─ › Scenes  · goblin-cave · rocky-cliffs · + New scene · History
│  ├─ › Ground & cliffs (brush toggle)  · granite · sandstone · slate · turf
│  ├─ › Walls & ruins · › Trees & foliage · › Set dressing · › Camps
│  └─ ⚙ Settings
│       Scene open: name · area type (town, fields, forest, cave, crypt) · size · exits to neighbours
│                   · how often · In the pool · Validate · Try it
│       No scene open: area streaming radius (#1869)
│  Edit (entity): position, variant, walkable footprint (fixes like #1858)
├─ Visuals [sun]  (screenshot: HD-2D lit forest)
│  ├─ › Lighting  · presets (crisp normals option C default) · god rays · cloud shadows
│  ├─ › Effects  · particles · light · blur
│  ├─ › Finish  · pixel finish presets
│  └─ ⚙ Settings  SAVED/NOW compare · Revert · Save as default
└─ Run [route]  (screenshot: run map)
   ├─ › Difficulty  · Easy · Medium · Hard
   ├─ › Progression  · starting points · XP per level · max run level · mastery
   └─ ⚙ Settings  Start at (town, fields, mini-dungeon, forest, crypt, final boss) · god mode · New run
```

Characters stay SmallScaleInt HD sprites; the scope filter enforces it.

Alternatives considered: *Characters top-level* (v1 rail; rejected: heroes are only swapped to test, which is Arena);
*Run tuning under Arena Settings* (rejected: progression is not combat and has many knobs, `progressionDefaults`);
*Audio top-level* (deferred: no music/voice knobs exposed yet; townsfolk voices are review decisions).

### The House of Loki (GBA ROM; editorPanels `tuning`; og #1274)

```
The House of Loki
└─ Tuning [sliders]  (only category: no category nav, no tool nav, no catalogue)
   ├─ › Run  · difficulty · start floor · bosses only · New run · Clear save
   ├─ › Cheats  · auto-aim · god mode · max stats
   └─ › Sound  · music volume · SFX volume
```

The content shows in the bottom drawer (portrait) or right panel. Alternatives considered: *catalogue of ROM sprites*
(rejected: the ROM is Adam's game, read-only, and edits go through SRAM only); *play + chat only* (rejected: #1274 ships
real knobs).

### RestoreBound (Kaboom.js import from finn; no editor declarations; og #1821, #1844)

```
RestoreBound
└─ (no categories) play + pinned chat only; no tool nav, no category nav, no drawer
   Candidate later: Tuning [sliders] › Battle (speed, difficulty) › Text (speed) › Sound (volumes)
```

Alternatives considered: *add Tuning now* (rejected: no editor hooks exist and the game's script is an imported family
game; a ticket can add hooks later); *map editor over Kaboom rooms* (rejected: rooms are code, not scene documents).

## Flows

**Place a monster in the arena (Goblin Cellar, phone portrait)**
1. Game is playing; tap Edit in the top bar. The game freezes with idle life (og #1808).
2. Tap the Arena icon (crossed swords). The bottom drawer opens at tray height: chips Monsters · Items · Environment ·
   Mechanics · Settings, Monsters selected.
3. The catalogue tray shows the game's approved monsters as catalogue cards. Long-press Goblin Brute, drag onto the
   floor; the ghost snaps to the grid and turns red on walls.
4. Release: the brute appears frozen, idling, selected (Select becomes active; move and rotate handles show). The
   tool nav was collapsed during the drag and re-expands. Edit opens its properties in the drawer; Trash deletes it.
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

- **A. Category-first (recommended):** per-game top-level categories, catalogue as the picker, one standard four-tool nav for every game.
  Matches Kevin's words directly and reuses the asset browser.
- **B. Tool-first (v1):** a permanent rail of Select/Place/Paint/Erase with a generic picker. Familiar from engine
  editors, but generic across games and it spends an edge on tools that drag-and-drop already covers.
- **C. Chat-first (inversion):** no editor navs, everything said to the chat with catalogue items attached. Cheapest,
  but loses the direct "knobs and dials" control Kevin wants from edit mode. Kept as the fallback for games without
  categories (RestoreBound).

## Open questions (each with the default that ships if unanswered)

1. **Do we need both side panels?** Answered by the layout: the left edge is always the tool nav; the catalogue and
   properties use the bottom drawer in portrait and the right panel in landscape and desktop. Never four navs.
2. **Tool nav side.** Default: left, collapsing to an orb with the active tool; auto-collapses during a catalogue drag
   in portrait. A left-handed setting could mirror it (Settings already has a touch-side control); default not mirrored.
3. **Tool set.** Kevin's four: Select, Hand, Trash, Edit, the same in every game. Placement is drag from the
   catalogue; paint is a brush toggle in paintable subcategories; Undo/Redo in the top bar. (Reverses the first
   draft, which retired the tool rail for a floating context bar.)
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
- New in v2: per-game category declarations with screenshot tiles (line-art fallback) and settings fields, the
  standard tool nav (Select, Hand, Trash, Edit), the nav slot rules and collapse, catalogue drag-and-drop placement,
  scene pool settings and Try it.
- Retired in v2 (after Kevin approves): the fixed category rail, v1's six-tool rail (replaced by the four-tool nav), the separate map picker sheet,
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
- The standard tool nav (Select, Hand, Trash, Edit) on every placeable game's artboards, expanded and collapsed, and
  during a drag in portrait.
- Category tiles in both states: in-game screenshot, and the line-art fallback.
- A review card per game that shows that game's nav hierarchy outline from this doc as-is, beside its artboards.
