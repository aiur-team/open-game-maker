# One UI per purpose

There is one entry for each purpose that more than one UI serves, in the canvas or in prod (core main f75469f5b,
2026-12-11). Each entry gives the variants, how they differ, a proposed single component or flow, and a pick: a named
variant, or `kevin`. Each `kevin` entry has a still at `assets-local/review/ui-library-picks/consolidate-<purpose>.png` on the host.

## Sound browsing

- **Variants:**
  - **New Game sound:** canvas NgSoundA/B, NgSoundFilters and NgMusicA/B/C; prod `routes/new/SoundStep.tsx`.
  - **Catalogue audio:** canvas CatAudio and ProdCatalogue; prod `components/glass/catalogue/AudioPreview.tsx` in `routes/catalogue-detail`.
  - **Editor music picker:** canvas CatEditorMusic; prod `components/glass/catalogue/EditorPicker.tsx`.
- **How they differ:**
  - New Game groups tracks by artist or pack, with like and dislike on each row, a plain play triangle and its own `<audio>` player.
  - The catalogue and the editor show waveform cards with an A/B compare and a shared transport.
  - Search and filters differ too (see Filters).
- **Proposal:** one sound browser built from waveform cards (#2517, in flight, makes audio cards show waveforms) and the
  AudioPreview engine. Search, the type chips and the filter sheet are shared. Each place adds only its own action:
  like and dislike in New Game, flag in the catalogue, A/B and save in the editor.
- **Pick:** `kevin`. The canvas left "Sound A vs B" open (choices-merge note); prod ships A without waveforms.
  Still: `consolidate-sound-browsing.png` (New Game | Catalogue | Editor).

## Asset pickers

- **Variants:**
  - **New Game adjust:** canvas NgAdjust, NgAdjustPacks and NgAdjustAssets; prod `routes/new/AdjustAssetGrid.tsx`, `AdjustStep.tsx`.
  - **Catalogue:** canvas CatHome; prod `components/glass/Catalogue.tsx`, `CatalogueSearch.tsx`.
  - **Editor:** canvas CatEditorAnim and the EditorPicks map sheet; prod `EditorPicker.tsx` and `features/editor/library/AssetLibrary.tsx`.
  - **Game allowlist:** canvas CatAllowlist and CatAllowAdd; prod `routes/game/allowlist/AllowlistScreen.tsx`.
- **How they differ:**
  - All four use similar cover tiles with a status badge and a used-in count.
  - New Game adds like and dislike under each tile and a detail sheet.
  - The catalogue adds search, type chips and filter dropdowns.
  - The editor shows a list beside a large preview, or (AssetLibrary) an overlay grid.
  - The allowlist in prod is a plain list.
- **Proposal:** one asset grid: the catalogue tile, search and filters, with a slot for each place's action (like/dislike,
  add to game, use in scene) and one detail sheet. The editor keeps its list-beside-preview layout for animations and
  music, built from the same tile.
- **Pick:** `kevin` (three layouts, all designed). Still: `consolidate-asset-pickers.png` (New Game | Catalogue | Editor).

## Chat composers

- **Variants:**
  - `features/build-chat/AiurComposer.tsx`, used by the build chat and `routes/game/EditConversation.tsx`
  - `features/worker-builds/TicketConversation.tsx`
  - `features/scope-chat/ScopeChat.tsx` (New Game talk)
  - `GlassComposerChrome` (`components/glass/GlassChrome.tsx`)
  - canvas Components "Chat surfaces", AgentChat, ChatA/B and NewGameChat
- **How they differ:** each conversation wires its own send, attach and voice. ScopeChat and TicketConversation carry
  their own input rows, and the chrome is shared only in part.
- **Proposal:** one composer, AiurComposer inside GlassComposerChrome (upload, tap-to-dictate, two-way voice, send),
  used by every conversation. Only the target (ticket, scope, edit) changes.
- **Pick:** AiurComposer. This is Kevin's 11-19 rule (every GM chat uses the aiur composer), and its flat, single-blue
  look is the library's.

## Filters

- **Variants:**
  - **New Game sound:** a sort and filter sheet (canvas NgSoundFilters; `SoundStep.tsx`).
  - **Catalogue:** type chips and dropdowns (canvas CatHome, ProdCatalogueFilters; `CatalogueSearch.tsx`).
  - **Editor library:** filter row in `AssetLibrary.tsx`; the canvas EditorPicks has Type, Set and Tags plus chips.
  - **New Game fonts:** NgFontsFilter; `FontsStep.tsx`.
- **How they differ:** all of them have search with a mic, then chips or dropdowns. Sound and fonts open a sheet, while
  the catalogue stays inline.
- **Proposal:** CatalogueSearch as the one search-and-filter bar. Filters beyond the chips open a GlassSheet with the same rows everywhere.
- **Pick:** CatalogueSearch (catalogue variant). It is the library component already, and the others are local copies.

## Preview players

- **Variants:**
  - `AudioPreview` (waveform, A/B, loop and transport)
  - SoundStep's play triangle on its own `<audio>`
  - the NgMusic `.mplay` buttons (canvas)
  - the EditorPicker transport
  - animation previews: `AnimationPreview.tsx`, and the editor's slider and loop
- **How they differ:** three audio players with different controls and their own playback state. Two tracks can play at
  once across screens.
- **Proposal:** one player engine (`audio-preview-engine.ts`, `playback-clock.ts`) behind every play button, with
  waveform cards (#2517). Animation previews keep AnimationPreview with the same transport buttons.
- **Pick:** AudioPreview.

## Settings toggles

- **Variants:**
  - the app settings (`routes/settings/SettingsScreen.tsx`, `SettingsPage.tsx`)
  - the in-game settings pages (`features/game-menu/family/SettingsPages.tsx`)
  - the dev panel controls (`features/editor/DevPanelControls.tsx`, canvas DevPanelKit)
  - the canvas Settings artboards
- **How they differ:** app and in-game settings use rows with GlassSwitch and GlassSegmented. The dev panel draws its own
  controls on the old cream paper and has reset dots.
- **Proposal:** one settings row (label, GlassSwitch/GlassSegmented/GlassSlider, optional reset dot) used by all
  three. The dev panel gets the glass look.
- **Pick:** the app settings rows, with DevPanelKit's reset dot added.

## Menus

- **Variants:**
  - `app/StudioMenu.tsx` (out of game)
  - the game menu family (`features/game-menu/family/PlayRoot.tsx`, `GameTools.tsx`, `SettingsPages.tsx`; #2155)
  - `features/game-menu/EditMenu.tsx`
  - canvas EditMenu, PlayMenu and the Components "Menu sheet rows"
- **How they differ:** the canvas menu is an orb row plus tall rows with icon tiles. The prod family uses compact rows
  and a "More" page. StudioMenu and EditMenu each build their own sheet.
- **Proposal:** one menu sheet (GlassSheet + GlassMenu) with an orb row and rows, used out of game, in play and in edit.
  Only the items change.
- **Pick:** the game menu family (#2155, later than the canvas). The row style follows the `menu-rows.png` pick in
  components.md.
