# #1376 External games: play-the-originals research cards (26 liked games)

Research date: 2026-12-10. Status: **research only** (ticket is `agent:parked`; Kevin asked for this research explicitly).
Source of the liked set: `docs/research/2026-11-26-armor-voice-external-games/context-dump.md` on the `research` branch,
sections 6 (Kevin's Game Scout export: 38 reviewed, 26 likes, 12 passes) and 7.1 (play originals first).

## Outcome

One card per liked game, so Kevin can pick a game and play it **unchanged, as it exists today**, before anything is
decided about importing it. Each card says what the player does, how deep the game is, the simplest legitimate way to
play it (browser, desktop, phone), real player evidence, and every gate (purchase, account, commercial data, browser
feature, install) up front. A separate log at the end keeps Kevin's play impressions apart from his first-pass votes.

Boundaries this doc keeps:

- A like is not approval to import; nothing here forks, installs, registers or catalogues a game in OGM (context dump
  section 0). No implementation tickets are proposed.
- How each game would plug into OGM (lifecycle, pause, input, audio, saves, hosting) is #1377's comparison, not this
  doc. Cards only note what a player meets when playing the original.
- Public sources only. No download links or binaries are recorded; links go to official project, store or play pages.
  Prefer the official route; third-party mirrors are named, not recommended.

## How to read a card

- **Play unchanged**: the first route to try. "Browser" means the page itself runs the game; it does not mean the
  game is comfortable on a phone or would work inside OGM.
- **Player evidence**: store or community ratings for the upstream game, dated where the source showed it. Stars and
  social likes are developer attention, not player reviews, and are labelled as such. Ratings for a native game say
  nothing about a community browser port.
- **Gates**: anything that costs money, needs an account, needs commercial data, or needs a browser feature or a
  native install.
- Labels: **verified** (seen on a primary page this pass), **reported** (search-indexed snapshot or secondary source;
  re-check before relying on it), **unknown**.

Steam, openttd.org, supertux.org and patch.gg pages could not be fetched from the research environment; their figures
come from search-indexed snapshots and are marked reported.

## Quick table

| #   | Game                 | Simplest way to play unchanged                         | Phone today                     | Cost / gates                                       |
| --- | -------------------- | ------------------------------------------------------ | ------------------------------- | -------------------------------------------------- |
| 1   | Mineclonia (Luanti)  | Install Luanti desktop, add Mineclonia from ContentDB  | Luanti Android (Play/F-Droid)   | Free; native install                               |
| 2   | OpenTTD              | Desktop (Steam/GOG/official site, free)                | No official mobile build        | Free                                               |
| 3   | OpenRCT2             | Desktop + your own RCT2 files                          | Official Android build (ARM)    | **Buy RCT2** (GOG/Steam)                           |
| 4   | Unciv                | Browser: official web build (new, partial)             | Android (Play/F-Droid)          | Free                                               |
| 5   | shapez               | Browser demo on official site                          | No                              | Full game **paid** (Steam); demo ends at level 7   |
| 6   | VoxeLibre (Luanti)   | Install Luanti desktop, add VoxeLibre from ContentDB   | Luanti Android (Play/F-Droid)   | Free; native install                               |
| 7   | SuperTux             | Desktop (Steam free / official site); browser WASM     | No official mobile build        | Free                                               |
| 10  | Warzone 2100         | Browser: official Web Edition                          | Tablets (official); phone n/a   | Free; WebGL2, 4–8 GiB RAM                          |
| 11  | Freeciv              | Desktop client from freeciv.org                        | No official                     | Free                                               |
| 13  | 3d.city              | Browser (author's GitHub Pages)                        | Unknown                         | Free; save/load broken upstream                    |
| 15  | OpenFront            | Browser: openfront.io                                  | Browser (reported)              | Free; online-first; Steam tier paid                |
| 16  | Wesnoth              | Desktop (Steam free / wesnoth.org)                     | Unknown this pass               | Free                                               |
| 17  | BrowserCol (FreeCol) | Browser: browsercol.com/play                           | Not stated (Chrome/Firefox)     | Free; beta                                         |
| 18  | Endless Sky          | Desktop (Steam/GOG free)                               | No                              | Free                                               |
| 25  | DevilutionX (Diablo) | Desktop + `spawn.mpq` shareware, or your own Diablo    | Android/iOS build targets       | Full game **buy Diablo** (GOG); noncommercial lic. |
| 26  | Little City          | Browser: littlecity.io                                 | Yes (author says)               | Free                                               |
| 27  | Baron                | Browser: baron.by.dai.studio                           | Yes, landscape, touch           | Free                                               |
| 29  | Oil Paint            | Browser demo on Patch                                  | No touch                        | Free; GPU-heavy                                    |
| 30  | Server Survival      | Browser: GitHub Pages                                  | Yes, touch                      | Free                                               |
| 31  | Painted Valley       | Browser demo on Patch                                  | No touch                        | Free; ~13 MB                                       |
| 33  | pmndrs Racing        | Browser: racing.pmnd.rs                                | Unknown                         | Free; optional upstream leaderboard                |
| 34  | Cuberun              | Browser: cuberun.adamkarlsten.com                      | Yes, on-screen buttons          | Free                                               |
| 35  | SYNTHBLAST           | Browser: synthblast.com                                | Touch code present (reported)   | Free                                               |
| 36  | Claude of Duty       | Run locally from source (no official hosted build)     | No                              | Free; needs Node + strong GPU                      |
| 37  | Cayley               | Browser: author's GitHub Pages                         | No (not documented)             | Free; streams third-party map/weather data         |
| 38  | Pillar Valley        | Browser (Expo web) or iOS/Android app                  | Yes (native apps)               | Free                                               |

Numbers are the export's row numbers in the context dump, so passes (8, 9, 12, 14, 19–24, 28, 32) are skipped.

## Cards: established games

### 1. Mineclonia on Luanti

- **Source**: [codeberg.org/mineclonia/mineclonia](https://codeberg.org/mineclonia/mineclonia); engine
  [luanti.org](https://www.luanti.org/en).
- **What you do**: Minecraft-style survival: mine, craft, build, farm, fight mobs, explore generated worlds; solo or on
  Luanti servers.
- **Depth**: a full survival game pack on a mature engine; ContentDB reviewers praise world generation and mod
  support ([ContentDB package](https://content.luanti.org/packages/ryvnf/mineclonia), reported).
- **Play unchanged**: install Luanti (Windows, macOS, Linux, Android), open its content browser, install Mineclonia,
  create a world. Requires Luanti 5.9+ (ContentDB, reported).
- **Phone**: Luanti on Android, via Google Play or F-Droid ([mobile docs](https://docs.luanti.org/for-players/mobile/)).
  A DMCA notice pulled the app from Google Play on 2026-08-27; the notice was rescinded and the app reinstated on
  2026-09-08 ([Luanti blog](https://blog.luanti.org/2026/09/08/dmca-rescinded/)). No iOS.
- **Browser**: a maintained but experimental community port exists,
  [paradust7/minetest-wasm](https://github.com/paradust7/minetest-wasm) (MIT), with a hosted instance at
  luanti.dustlabs.io; desktop Chromium only per #1388's research ([PR #2415](https://github.com/its-everdred/open-game-maker/pull/2415),
  `docs/research/2026-12-10-external-games-luanti-viability.md`). Whether Mineclonia itself loads there is not verified
  here; treat it as a look, not the faithful route. The context dump's inspected WASM build needed threads, JSPI and
  ~1.875 GiB initial memory.
- **Player evidence**: ContentDB 582,487 downloads (context dump, 2026-11-26); one ContentDB thread says it runs on
  devices where MineClone2 crashes (reported). Reviewers note downloads are inflated by frequent updates.
- **Gates**: none paid; native install required.
- **Questions for Kevin**: survival or creative? Mineclonia or VoxeLibre feel closer to what you wanted from
  "Minecraft-like"?

### 2. OpenTTD

- **Source**: [github.com/OpenTTD/OpenTTD](https://github.com/OpenTTD/OpenTTD).
- **What you do**: build a transport company: roads, rail, ships, aircraft; move passengers and cargo between towns
  and industries for profit over decades of game time.
- **Depth**: very deep, open-ended sandbox with scenarios, AI opponents, multiplayer and a large mod (NewGRF) scene.
- **Play unchanged**: free on [Steam](https://store.steampowered.com/app/1536610/OpenTTD) and
  [GOG](https://www.gog.com/en/game/openttd), or from the official site. Free OpenGFX/OpenSFX/OpenMSX base sets are
  offered on first start; original Transport Tycoon data is optional.
- **Browser**: no official hosted web build; upstream has an Emscripten target. An unofficial fan port
  (`openttd-online.pages.dev`, OpenTTD 15.2) exists; provenance unverified.
- **Phone**: no official mobile build.
- **Player evidence**: Steam "Overwhelmingly Positive", 96% of ~14–16k reviews; GOG 4.9/5 from 91 reviews (reported).
- **Gates**: none.
- **Questions for Kevin**: is the dense desktop UI fun for you, or only the idea of it?

### 3. OpenRCT2

- **Source**: [github.com/OpenRCT2/OpenRCT2](https://github.com/OpenRCT2/OpenRCT2); site
  [openrct2.org](https://openrct2.org/).
- **What you do**: RollerCoaster Tycoon 2: build a theme park, design coasters, manage guests, staff and money;
  scenarios and sandbox; multiplayer.
- **Depth**: the full RCT2 game (plus expansions) with engine fixes and extras.
- **Play unchanged**: **needs original RollerCoaster Tycoon 2 or RCT Classic files**
  ([Getting RCT2 docs](https://docs.openrct2.io/en/latest/installing/getting-rct2.html)). Buy on GOG (recommended on
  macOS/Linux) or Steam; both include Wacky Worlds and Time Twister. Then install OpenRCT2 for Windows, macOS, Linux or
  Android (official ARM build listed on openrct2.org, reported).
- **Browser**: unofficial `openrct2-online.pages.dev` asks you to upload your RCT2 files to the page; provenance
  unverified, so do not use it with purchased data.
- **Player evidence**: no store page for OpenRCT2 itself; 16,609 GitHub stars (context dump; attention, not reviews).
- **Gates**: **purchase** of RCT2; native install.
- **Questions for Kevin**: worth buying RCT2 (cheap on GOG) to try it on desktop first?

### 4. Unciv

- **Source**: [github.com/yairm210/Unciv](https://github.com/yairm210/Unciv).
- **What you do**: Civilization V-style 4X: found cities, research, build, expand, diplomacy and war, on a hex map.
- **Depth**: full Civ V ruleset plus mods; long campaigns.
- **Play unchanged**:
  - **Browser (new)**: maintainer-hosted [yairm210.github.io/Unciv/web/](https://yairm210.github.io/Unciv/web/) since
    upstream PR [#15973](https://github.com/yairm210/Unciv/pull/15973) merged 2026-11-12 (verified). Vanilla
    single-player only; named saves in IndexedDB; multiplayer rejected. The PR calls it "a first playable milestone,
    not a claim of full browser feature parity"; review comments report a save/load happiness bug, a stall loading
    from a custom location, and an exception after a few turns.
  - **Phone**: Android via Google Play or F-Droid (verified on README). No iOS.
  - **Desktop**: itch.io, Flathub, Windows installer, Homebrew. Not on Steam ("Steam has decided that they don't want
    to host Unciv", README FAQ).
- **Player evidence**: 4.8/5 across 378 itch ratings (context dump, 2026-11-26); Google Play ~54.9K reviews (reported,
  average not captured).
- **Gates**: none.
- **Questions for Kevin**: try the Android app first (mature) and the web build second (to see the browser gap).

### 5. shapez (original shapez.io)

- **Source**: [github.com/tobspr-games/shapez.io](https://github.com/tobspr-games/shapez.io). Not shapez 2 (separate
  paid game).
- **What you do**: factory automation: extract shapes and colours, cut, rotate, stack and paint them with belts and
  machines to meet ever larger delivery goals.
- **Depth**: 26+ levels then endless freeplay; Puzzle DLC on Steam.
- **Play unchanged**: the official browser demo (free, demo-limited); the Steam demo lets you play to level 7. Full
  game is **paid** on [Steam](https://store.steampowered.com/app/1318690/) (seen around $9–13 incl. sales; reported).
  Building the GPL source yourself is legitimate but is not "unchanged as shipped".
- **Phone**: none official.
- **Player evidence**: Steam "Overwhelmingly Positive", 96% of ~12.2k reviews; GOG ~4.3/5 from 43, with a note that
  GOG is stuck on 1.0 (reported).
- **Gates**: purchase for the full game.
- **Questions for Kevin**: does the demo hook you enough to judge?

### 6. VoxeLibre on Luanti

- **Source**: [github.com/VoxeLibre/VoxeLibre](https://github.com/VoxeLibre/VoxeLibre) (canonical host is Mesehub).
- **What you do**: Minecraft-style survival with its own redstone-like (Mesecons) systems, structures and weapons.
- **Depth**: ContentDB calls it beta: "fully playable, but not yet feature-complete" (reported). v0.90 (Aug 2025) added
  dynamic settings and fire spread ([GamingOnLinux](https://www.gamingonlinux.com/2025/08/the-minecraft-like-free-and-open-source-game-voxelibre-v0-90-brings-dynamic-settings-and-new-fire-spreading/page=1/)).
- **Play unchanged**: same as Mineclonia: install Luanti, pick VoxeLibre in the built-in content browser.
- **Phone / browser**: same as Mineclonia (Android via Google Play, reinstated 2026-09-08, or F-Droid; experimental
  desktop-Chromium browser port, see #1388 / PR #2415).
- **Player evidence**: ContentDB 798,940 downloads (context dump); reviews mostly positive, e.g. "the best minecraft
  clone we don't deserve" (reported).
- **Gates**: none paid; native install.
- **Questions for Kevin**: play one world each of Mineclonia and VoxeLibre back to back.

### 7. SuperTux

- **Source**: [github.com/SuperTux/supertux](https://github.com/SuperTux/supertux).
- **What you do**: classic 2D side-scrolling platformer (Mario-like): run, jump, collect, beat bosses across worlds;
  built-in level editor.
- **Depth**: complete multi-world story mode plus add-on levels.
- **Play unchanged**: free on [Steam](https://store.steampowered.com/app/1572920/SuperTux/) or the official site
  (Windows, macOS, Linux). Browser: since 0.6.3 the game compiles to WASM and the project's play portal serves stable
  and nightly web builds (context dump; this pass could not reach play.supertux.org to re-verify).
- **Phone**: no official mobile build; the web build is not documented for touch.
- **Player evidence**: Steam "Very Positive", ~1.2k reviews, ~94% (reported). Complaints: difficulty spikes in worlds
  2–3 and an outdated Steam build (aggregator summary, reported).
- **Gates**: none.
- **Questions for Kevin**: is a Mario-like what you want from the "small action game" slot?

### 10. Warzone 2100

- **Source**: [github.com/Warzone2100/warzone2100](https://github.com/Warzone2100/warzone2100).
- **What you do**: 3D real-time strategy: base building, research tree (400+ techs), custom unit design, campaign and
  skirmish against AI.
- **Depth**: full campaign plus skirmish and (desktop) online multiplayer.
- **Play unchanged**: **official browser Web Edition** at play.wz2100.net
  ([announcement, 2025-06-11](https://wz2100.net/news/warzone-2100-web-edition/)). Needs WebAssembly + WebGL 2 and
  4–8+ GiB RAM; tablets incl. iPad/Android supported; reduced textures; single-player only; campaign videos stream
  online; saves live in browser storage and are lost if site data is cleared
  ([emscripten README](https://sources.debian.org/src/warzone2100/4.6.3-1/platforms/emscripten/README.md)). Desktop is
  free from wz2100.net, [Steam](https://store.steampowered.com/app/1241950/warzone_2100/) or itch.
- **Phone**: tablets yes; phones not claimed.
- **Player evidence**: Steam "Very Positive", ~1.6k reviews, ~90% (Steambase, Jul 2026, reported).
- **Gates**: none paid; device memory.
- **Questions for Kevin**: does RTS work for you on a tablet?

### 11. Freeciv

- **Source**: [github.com/freeciv/freeciv](https://github.com/freeciv/freeciv).
- **What you do**: Civilization II-lineage 4X: cities, research, diplomacy, war; solo vs AI or multiplayer.
- **Depth**: very deep, decades-old, many rulesets.
- **Play unchanged**: desktop client from freeciv.org (Windows, macOS, Linux; also Microsoft Store listing, reported).
- **Browser**: several lineages, none official-and-current: Freeciv-web (server stack), FCIV.NET/Freeciv 3D (online
  service, back online Jan 2026 per [forum](https://forum.freeciv.org/f/viewtopic.php?p=109959)), and the
  wasmga.me local-worker WASM port (client + AI server in the page; 3.2.6; no external multiplayer; context dump).
  Online services may need an account; not verified this pass.
- **Phone**: none official.
- **Player evidence**: Open Hub 4.4/5 from 38 ratings; MobyGames 3.5/5 from 6 (reported). Not on Steam.
- **Gates**: none paid.
- **Questions for Kevin**: compare with Unciv; you liked both, and they overlap heavily.

### 13. 3d.city (Micropolis)

- **Source**: [github.com/lo-th/3d.city](https://github.com/lo-th/3d.city).
- **What you do**: SimCity-style city builder (Micropolis simulation) in 3D: zone, power, roads, budget, disasters.
- **Depth**: classic Micropolis rules; the author built it to test WebGL/Three.js performance.
- **Play unchanged**: browser at [lo-th.github.io/3d.city](https://lo-th.github.io/3d.city/index.html) (WebGL2) or the
  WebGPU page (verified on README).
- **Phone**: unknown.
- **Player evidence**: ~1.6–1.8k GitHub stars (attention); featured in Chrome Experiments (2014); no player reviews
  found. Last push reported Nov 2023.
- **Gates**: README roadmap lists **"Fixe save and loading"**: long sessions cannot be relied on. License text conflict
  (README MIT vs GPLv3/MicropolisJS + EA notices; context dump) matters only for import, not for playing.
- **Questions for Kevin**: is the city sim itself or the 3D look the draw? (Little City covers the look.)

### 15. OpenFront

- **Source**: [github.com/openfrontio/OpenFrontIO](https://github.com/openfrontio/OpenFrontIO).
- **What you do**: real-time territory-control strategy on real-world maps: expand borders, build, ally, launch
  nukes; big public lobbies plus solo vs bots.
- **Depth**: short matches, competitive online meta.
- **Play unchanged**: browser at openfront.io (free); Early Access on
  [Steam](https://store.steampowered.com/app/3560670/OpenFront/) since Sep 2026 with shared servers and cross-play;
  Steam purchase includes a month of a $9.99 subscription, "never pay-to-win" (reported). A CrazyGames embed exists
  (third party).
- **Phone**: browser (reported; not verified for comfort).
- **Player evidence**: Steam "Very Positive" (~1.1k at one snapshot, ~88% at another; reported). Publisher claims
  1M+ monthly web players (attributed claim).
- **Gates**: online-first; solo exists, but the full experience is multiplayer on upstream servers; store/cosmetics.
- **Questions for Kevin**: did you like it as a multiplayer party game or as solo strategy?

### 16. The Battle for Wesnoth

- **Source**: [github.com/wesnoth/wesnoth](https://github.com/wesnoth/wesnoth).
- **What you do**: turn-based fantasy tactics on hex maps: recruit units, level them, carry veterans through long
  story campaigns; multiplayer.
- **Depth**: very deep; many official and user campaigns.
- **Play unchanged**: free on [Steam](https://store.steampowered.com/app/599390) or wesnoth.org (Windows, macOS,
  Linux). Browser: Rosebud's community Emscripten port ([write-up](https://rosebud.ai/engineering/porting-wesnoth-with-amnesiac-agents));
  not official.
- **Phone**: mobile store availability and price not verified this pass.
- **Player evidence**: Steam "Very Positive", 94% of ~5.0k reviews; 96% of recent (reported).
- **Gates**: none on desktop.
- **Questions for Kevin**: one campaign's first 3–4 scenarios is a fair test.

### 17. FreeCol / BrowserCol

- **Source**: [github.com/shivan2418/browsercol](https://github.com/shivan2418/browsercol) (port of FreeCol).
- **What you do**: Colonization-style 4X: settle the New World, build colonies and trade, then fight for independence.
- **Depth**: full FreeCol rules, AI included.
- **Play unchanged**: browser at [browsercol.com/play](https://browsercol.com/play/) in Chrome or Firefox; no install,
  no account; saves in IndexedDB with `.fsg` export/import and its own autosave (verified on README). Native FreeCol
  (Java desktop) is the original.
- **Phone**: not stated; pointer/keyboard UI.
- **Player evidence**: FreeCol ~728 stars vs BrowserCol 3–4 stars (attention); BrowserCol is in beta with 39 open
  issues (verified). No review aggregate found.
- **Gates**: none.
- **Questions for Kevin**: does colonial 4X hold up next to Unciv/Freeciv?

### 18. Endless Sky

- **Source**: [github.com/endless-sky/endless-sky](https://github.com/endless-sky/endless-sky).
- **What you do**: 2D space trading and combat (Escape Velocity-like): trade, take missions, buy and outfit ships,
  follow a long story.
- **Depth**: hundreds of hours reported by players; mods.
- **Play unchanged**: free on [Steam](https://store.steampowered.com/app/404410/Endless_Sky) and GOG (Windows, macOS,
  Linux). Browser: community "Endless Web" at play-endless-web.com
  ([fork](https://github.com/thomasballinger/endless-web)); last push reported May 2023.
- **Phone**: none official.
- **Player evidence**: Steam ~92% of ~6.4–7k reviews; GOG 4.4/5 from 50 (reported). Praise: story, Escape Velocity
  feel, mods. Complaints: daunting start; later difficulty walls (reported Steam/Metacritic quotes).
- **Gates**: none.
- **Questions for Kevin**: the first hour is the weakest; give it past the first ship upgrade.

### 25. DevilutionX (Diablo)

- **Source**: [github.com/diasurgical/DevilutionX](https://github.com/diasurgical/DevilutionX).
- **What you do**: original Diablo (and Hellfire): descend 16 dungeon levels, loot, level up, kill Diablo.
- **Depth**: the complete 1996 game with quality-of-life fixes.
- **Play unchanged**:
  - **Free shareware**: DevilutionX + `spawn.mpq` from the shareware version (Warrior only, first levels).
  - **Full game**: **buy Diablo** (GOG, includes Hellfire; ~$9.99 in older coverage) and copy `DIABDAT.MPQ` (plus the
    Hellfire `.mpq` files) into DevilutionX (verified on README). Desktop, Android, iOS and consoles are build targets.
  - **Browser**: not DevilutionX itself. The separate diabloweb project (d07RiV; based on the older Devilution code)
    hosts the shareware in-page and accepts your own `DIABDAT.MPQ`
    ([PC Gamer](https://www.pcgamer.com/games/rpg/you-can-play-the-original-and-best-version-of-diablo-in-your-browser-again)).
- **Player evidence**: 10,047 GitHub stars (attention); broad press coverage; no aggregate for DevilutionX.
- **Gates**: **purchase** of Diablo for the full game; **Sustainable Use License, non-commercial only** (verified) —
  fine for Kevin playing it, a blocker for catalog use.
- **Questions for Kevin**: shareware is enough to decide whether you want it.

## Cards: browser-native and small projects

### 26. Little City

- **Source**: [github.com/yaoderek/littlecity](https://github.com/yaoderek/littlecity).
- **What you do**: place blocks that grow into a hand-drawn island town; fly down into it; nuke it and watch it
  rebuild; hunt 80+ special buildings and events ("grow a town" auto-builds one).
- **Depth**: relaxing toy/sandbox, no fail state or progression.
- **Play unchanged**: browser at [littlecity.io](https://littlecity.io/); works on phones (author, verified on README).
- **Player evidence**: creator post 963 likes / 57,406 views (attention, context dump); 3 stars.
- **Gates**: none; upstream counts plays with analytics.

### 27. Baron

- **Source**: [github.com/dai-studio/ex-baron](https://github.com/dai-studio/ex-baron).
- **What you do**: pick a plane (biplane, turboprop, jet), paint and wheels; free flight over procedural terrain,
  cross-country routes with landing medals, skywriting scored 0–100.
- **Depth**: three modes with scoring; short sessions.
- **Play unchanged**: browser at [baron.by.dai.studio](https://baron.by.dai.studio); keyboard, touch (landscape; drag
  to steer, throttle lever, optional tilt) and gamepad; saves settings and records locally (verified on README).
- **Player evidence**: Hacker News discussion 2026-11-15 (~60–68 comments; flight-feel praise, control criticism;
  reported via mirror and context dump).
- **Gates**: none.

### 29. Oil Paint

- **Source**: [patch.gg/blendi/oil-paint](https://patch.gg/blendi/oil-paint/files) (public Git on Patch, not GitHub).
- **What you do**: walk through autumn woods or a snowy aurora ridge rendered as oil-paint strokes.
- **Depth**: **a scene, not a game**: no objectives, progression or sound (context dump).
- **Play unchanged**: hosted demo linked from the Patch page (not re-verified; patch.gg unreachable from research
  environment).
- **Phone**: no touch navigation; author performance figures used an RTX 4090.
- **Player evidence**: creator post 8,020 likes / 461,890 views (attention).
- **Gates**: desktop GPU.

### 30. Server Survival

- **Source**: [github.com/pshenok/server-survival](https://github.com/pshenok/server-survival).
- **What you do**: cloud-architect tower defence: place and connect 26 service types so real traffic reaches its
  destination, block DDoS, manage budget and reputation.
- **Depth**: Survival (core), Campaign (25 levels, 5 chapters), Sandbox (verified on README).
- **Play unchanged**: browser at [pshenok.github.io/server-survival](https://pshenok.github.io/server-survival/); "No
  install, no build, no account"; phones and tablets supported with tap/pan/pinch/rotate.
- **Player evidence**: ~6.1–6.5k GitHub stars (attention); positive DEV Community write-ups; no player review aggregate.
- **Gates**: none. Campaign/sandbox persistence not documented (only the local Survival scoreboard and `?arch=` URLs).

### 31. Painted Valley

- **Source**: [patch.gg/blendi/painted-valley](https://patch.gg/blendi/painted-valley/files).
- **What you do**: explore a painted meadow, river, tarn and village; change lighting.
- **Depth**: **a scene, not a game**: houses not enterable, no NPCs, quests or combat (context dump).
- **Play unchanged**: hosted demo linked from the Patch page (~13 MB; not re-verified). Gamepad works; no touch.
- **Player evidence**: creator post 1,830 likes / 73,577 views (attention).
- **Gates**: desktop GPU; hosted demo uses ambient audio that is not in the source.

### 33. pmndrs Racing

- **Source**: [github.com/pmndrs/racing-game](https://github.com/pmndrs/racing-game).
- **What you do**: low-poly desert time-trial racer: drive, boost, beat your time; minimap.
- **Depth**: one track; demo-scale.
- **Play unchanged**: browser at [racing.pmnd.rs](https://racing.pmnd.rs/) (README calls it the "current state"
  demo). Earlier research got HTTP 403 from the research environment, not proof it is down.
- **Phone**: no mobile steering found in source (context dump).
- **Player evidence**: 2,226 stars (attention); last push Feb 2023.
- **Gates**: upstream leaderboard uses a Supabase service; optional for play.

### 34. Cuberun

- **Source**: [github.com/akarlsten/cuberun](https://github.com/akarlsten/cuberun).
- **What you do**: steer left/right through a neon cube field as speed rises with synthwave music; reach the rainbow
  level.
- **Depth**: arcade high-score loop.
- **Play unchanged**: browser at [cuberun.adamkarlsten.com](https://cuberun.adamkarlsten.com); A/D or arrows, on-screen
  buttons on touch; play with sound on (visuals sync to music) (verified on README).
- **Player evidence**: won Fun Side Project of the Year, React Open Source Awards 2022 (context dump); 347 stars.
- **Gates**: none.

### 35. SYNTHBLAST

- **Source**: [github.com/brianrisk/SYNTHBLAST-threejs-game](https://github.com/brianrisk/SYNTHBLAST-threejs-game).
- **What you do**: retro-futuristic tank arcade: shoot tanks, collect dropped ammo, drive over every yellow pad to
  clear a level; level 7+ is "ZOMBIE MODE".
- **Depth**: level-based arcade.
- **Play unchanged**: browser at [synthblast.com](https://synthblast.com) (verified on README); keyboard and touch code
  present (context dump).
- **Player evidence**: 142 stars; positive three.js forum replies (developer showcase, not reviews).
- **Gates**: none.

### 36. Claude of Duty

- **Source**: [github.com/mshumer/Claude-of-Duty](https://github.com/mshumer/Claude-of-Duty).
- **What you do**: first-person shooter in a procedurally generated market street: enterable buildings, AI soldiers
  with cover and ragdolls; ADS, slide, mantle, lean. No objectives described.
- **Depth**: prototype/tech demo.
- **Play unchanged**: **no official hosted build**: run locally (`npm install`, `npm run dev`). A community port
  (Genex) is hosted but is not the original (context dump).
- **Phone**: no; mouse/keyboard only. README reports 28–30 fps p50 on an Apple silicon laptop after optimisation.
- **Player evidence**: 3,533 stars; creator post 7,802 likes / ~5.08M views (attention).
- **Gates**: Node toolchain and a strong GPU; this is the one card Kevin cannot just open in a tab.
- **Executor note**: OGM can't run it for Kevin without installing it (research-only hold); try the community port if a
  hosted look is enough, otherwise this needs Kevin's go-ahead to run locally on the PC.

### 37. Cayley

- **Source**: [github.com/lauramionel/cayley-flight-simulator](https://github.com/lauramionel/cayley-flight-simulator).
- **What you do**: study-level flight sim: nine light aircraft, full start-up to landing, VOR/NDB/ILS approaches,
  autopilot, systems and injected failures over real terrain with live weather. No ATC, traffic or flight planning.
- **Depth**: deep for sim fans; not a "game" loop.
- **Play unchanged**: browser at [lauramionel.github.io/cayley-flight-simulator](https://lauramionel.github.io/cayley-flight-simulator/);
  keyboard plus auto-detected joystick/gamepad; P pauses (verified on README).
- **Phone**: not documented; README lists mobile as a weak area.
- **Player evidence**: 10 stars; creator post 298 likes / 19,050 views (attention).
- **Gates**: streams EOX imagery, Tilezen terrain, OpenFreeMap tiles, Open-Meteo weather (non-commercial) and
  OurAirports; optional Esri key for alternative imagery. Free to play; availability depends on those services.

### 38. Pillar Valley

- **Source**: [github.com/EvanBacon/pillar-valley](https://github.com/EvanBacon/pillar-valley).
- **What you do**: one-tap timing: swing between pastel pillars, collect gems, chase a high score.
- **Depth**: endless arcade loop with progress/currency.
- **Play unchanged**: browser at [pillarvalley.expo.app](https://pillarvalley.expo.app/), or native apps on the
  [App Store](https://apps.apple.com/us/app/id1336398804) and Google Play (verified links on README). The native app is
  the most faithful phone test; the current web export skips audio (context dump).
- **Player evidence**: App Store 4.9/5 from 19 ratings (reported; small sample).
- **Gates**: none.

## Kevin's play impressions (separate from the 2026-11-26 votes)

The votes in the context dump stay as recorded. Add play impressions here after playing; do not edit the vote column.

| #   | Game                 | First-pass vote | Played on (device, route, date) | Time played | Impression (Kevin's words) | Want deeper research? |
| --- | -------------------- | --------------- | ------------------------------- | ----------- | -------------------------- | --------------------- |
| 1   | Mineclonia           | like            |                                 |             |                            |                       |
| 2   | OpenTTD              | like            |                                 |             |                            |                       |
| 3   | OpenRCT2             | like            |                                 |             |                            |                       |
| 4   | Unciv                | like            |                                 |             |                            |                       |
| 5   | shapez               | like            |                                 |             |                            |                       |
| 6   | VoxeLibre            | like            |                                 |             |                            |                       |
| 7   | SuperTux             | like            |                                 |             |                            |                       |
| 10  | Warzone 2100         | like            |                                 |             |                            |                       |
| 11  | Freeciv              | like            |                                 |             |                            |                       |
| 13  | 3d.city              | like            |                                 |             |                            |                       |
| 15  | OpenFront            | like            |                                 |             |                            |                       |
| 16  | Wesnoth              | like            |                                 |             |                            |                       |
| 17  | BrowserCol (FreeCol) | like            |                                 |             |                            |                       |
| 18  | Endless Sky          | like            |                                 |             |                            |                       |
| 25  | DevilutionX          | like            |                                 |             |                            |                       |
| 26  | Little City          | like            |                                 |             |                            |                       |
| 27  | Baron                | like            |                                 |             |                            |                       |
| 29  | Oil Paint            | like            |                                 |             |                            |                       |
| 30  | Server Survival      | like            |                                 |             |                            |                       |
| 31  | Painted Valley       | like            |                                 |             |                            |                       |
| 33  | pmndrs Racing        | like            |                                 |             |                            |                       |
| 34  | Cuberun              | like            |                                 |             |                            |                       |
| 35  | SYNTHBLAST           | like            |                                 |             |                            |                       |
| 36  | Claude of Duty       | like            |                                 |             |                            |                       |
| 37  | Cayley               | like            |                                 |             |                            |                       |
| 38  | Pillar Valley        | like            |                                 |             |                            |                       |

## Suggested play order (proposed default, not a ranking)

Lowest friction first, so Kevin spends minutes, not setup, per game:

1. **Open in a phone browser now** (no install, touch documented): Baron, Server Survival, Cuberun, Little City,
   SYNTHBLAST, Pillar Valley (or its app).
2. **Open in a desktop browser** (WebGL/keyboard): Warzone 2100 Web Edition, Unciv web, BrowserCol, 3d.city,
   OpenFront, pmndrs Racing, Cayley, Oil Paint, Painted Valley, shapez demo, diabloweb shareware for Diablo.
3. **Free desktop/Android installs**: OpenTTD, SuperTux, Wesnoth, Endless Sky, Freeciv, Unciv Android, Luanti with
   Mineclonia and VoxeLibre.
4. **Needs a purchase or a local build** (ask before doing): OpenRCT2 (buy RCT2), full Diablo (buy Diablo), full shapez,
   Claude of Duty (local Node run).

## Risks

| Risk                                                                      | Detection                                   | Fallback                                                         |
| ------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| Kevin judges a desktop game by an immature browser port and dislikes it   | Card says which route is the faithful one   | Play the native route before recording an impression             |
| Store figures drift (all "reported" numbers are search-indexed snapshots) | Re-check the linked page on the day         | Treat numbers as order-of-magnitude, not facts                   |
| Unofficial mirrors (OpenTTD/OpenRCT2 "online") misuse uploaded game data  | Card names them as unverified               | Use official desktop builds; never upload purchased data to them |
| Hosted demos of small projects disappear (single-author GitHub Pages)     | Link fails                                  | Source repo still builds locally; ask before running it          |
| Likes read as import approval                                             | Any ticket or PR citing this doc as a go    | Section 0 of the context dump and this doc's boundaries apply    |

## Open questions

| Question                                                                                    | Recommended default                                                     | What changes if answered differently                       |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------- |
| Which phone does Kevin play on (iOS or Android)?                                            | Assume iPhone: Luanti, Unciv Android and DevilutionX phone routes drop  | Android opens Luanti, Unciv and OpenRCT2 on phone          |
| Buy RCT2 and Diablo to try OpenRCT2 / full DevilutionX?                                     | No purchase yet: try Diablo shareware first; hold OpenRCT2              | A purchase lets those two cards get real impressions       |
| Run Claude of Duty locally on the PC?                                                       | Not under the research-only hold; use the community port to look        | A local run gives a faithful impression of the original    |
| Re-verify blocked hosts (Steam, openttd.org, supertux.org, patch.gg) from a normal browser? | Yes, during Kevin's play session; update "reported" labels as he goes   | None for the decision; only confidence in the numbers      |
