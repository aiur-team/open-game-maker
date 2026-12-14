# Game export: research report (#1482)

**Prepared 2026-12-01. Research only.** The ticket asks how a player could download an OGM game and play it offline,
as a local HTML file and on retro handhelds such as the Miyoo Mini Flip. This report ranks the targets, checks what
the handhelds can run, lists what OGM needs, and proposes a first slice. The build order is in
[draft-tickets.md](draft-tickets.md). None of those tickets go live until Kevin approves them.

## Recommendation

1. **First slice: "Download as HTML".** One button in the game's menu downloads a zip that plays offline. Unzip it
   and open `index.html`; the same zip uploads to itch.io unchanged. A single-file `.html` variant is possible for
   small 2D games, but it is a stretch goal, not the first cut (see §3.1).
2. **Handhelds that run it for free: Android handhelds** (Retroid Pocket, AYN Odin, Anbernic's Android models).
   They have Chrome and the Gamepad API, so the HTML export runs there with no extra work. They are the only handheld
   family an OGM game can reach without a second runtime.
3. **The Miyoo Mini Flip cannot run an OGM game as built.** It has a dual-core Cortex-A7 at 1.2 GHz, 128 MB of RAM,
   a 32-bit ARM OS and no browser. OGM games are Phaser 4 or three.js on WebGL. Reaching it means a separate,
   deliberately limited "retro" game kind that compiles to a fantasy-console cart, the way GB Studio and PICO-8
   shape their authoring around their targets. Treat it as a spike with a go/no-go: a TIC-80 cart from a small 2D
   template, played on the real device (draft E7).
4. **Rights block most pack games from export today.** Nine of the twelve licence rows in
   `packages/asset-cards/data/licenses.json` have `audience: private`. Under the strict reading, only games built
   entirely from CC0 (Kenney, KayKit) or the two other public licences (ansimuz, caseportman) can be exported for sharing. That is a
   decision for Kevin (§4, D1), not an engineering fix.

## 1. Export targets, ranked

| Rank | Target | Value | Effort | Notes |
|---|---|---|---|---|
| 1 | Offline zip (`index.html` + files) | High: any desktop browser, itch.io, Android handhelds | Medium | Needs an offline host page, local saves and the rights gate (§3) |
| 2 | Android handhelds | High for handheld play | ~0 after rank 1 | Chrome plus the Gamepad API; check 4:3 and 640×480 layouts |
| 3 | itch.io upload | Medium: public sharing | Low after rank 1 | The zip is itch's HTML format. Uploading needs Kevin's itch account and is public, so it is his call (draft E8) |
| 4 | Single self-contained `.html` | Medium: one file to send | Medium-high | Everything inlined as data. It suits small 2D games; three.js games get large (§3.1) |
| 5 | PWA install per game | Low-medium | Medium | The host already has a service worker (`packages/host/src/sw`). It needs the hosted site, so it is not a true export |
| 6 | Desktop wrapper (Tauri or Electron) | Low | Medium-high | The zip already runs in any browser. Electron adds ~100 MB, and Tauri needs per-OS signing. Defer |
| 7 | Miyoo Mini family | High for Kevin; low reach | High; uncertain | Needs the retro game kind (§2). Spike first |
| 8 | Linux ARM64 handhelds (muOS, Knulli, ROCKNIX) | Medium | High | No browser runtime ships in PortMaster. They need a native runtime (§2) |

## 2. Retro handheld paths

### Devices

| Device family | SoC and RAM | OS | Screen | Browser |
|---|---|---|---|---|
| Miyoo Mini v4 / Mini Plus / Mini Flip | SigmaStar SSD202D, 2× Cortex-A7 1.2 GHz (32-bit ARM), 128 MB, no 3D GPU in use | Stock, OnionOS (community Flip build) | 750×560 (Mini v4, Flip 2.8"), 640×480 (Plus 3.5") | None |
| Anbernic RG35XX family, RG28XX, TrimUI | Allwinner H700, 4× Cortex-A53 (64-bit), 1 GB, Mali-G31 | muOS, Knulli (PortMaster) | 640×480 mostly | None |
| RK3566 handhelds (RG353, Miyoo Flip) | 4× Cortex-A55, 1–2 GB, Mali-G52 | ROCKNIX, ArkOS, stock | 640×480, 720×720 and others | None on Linux; Chrome on Android builds |
| Android handhelds (Retroid, AYN, Anbernic Android) | Snapdragon or Unisoc, 3–16 GB | Android | 16:9 or 4:3 | Chrome |

Every one of these presents D-pad, A/B/X/Y, L/R and Start/Select. On Android the buttons reach the browser as a
standard gamepad. OGM's host already maps the Gamepad API to game actions (`packages/host/src/gamepad.ts`), and
#1394 made the host the only controller layer, so games need no handheld-specific input code.

### Runtimes on those devices

| Runtime | Miyoo Mini family | H700 / RK3566 Linux | Can an OGM game reach it? |
|---|---|---|---|
| Browser | No | No browser in PortMaster or the firmwares | Only on Android |
| PortMaster (Love2D, Godot via FRT, SDL ports) | Not supported on Onion or Mini stock firmware | Yes: muOS, Knulli, ROCKNIX, ArkOS | Only by rewriting the game for Love2D or Godot, or by shipping a native OGM runtime as a port |
| PICO-8 carts | Yes: Onion runs them with fake-08 by default; the official binary is optional and paid | Yes | Only if the game is authored as a PICO-8 cart (Lua, 128×128, 16 colours). PICO-8 is proprietary, so it is a poor target |
| TIC-80 carts | Yes, on Onion; the TIC-80 wiki says performance on the Mini Plus "is not great, but simple games are playable" | Yes | Plausible: TIC-80 runs JavaScript (quickjs-ng) as well as Lua, at 240×136 with 16 colours. A restricted 2D game kind could compile to a cart |
| EasyRPG (RPG Maker 2000/2003) | libretro core; Onion support not confirmed | Yes | Only for RPG Maker-shaped games; converting an OGM game is a rewrite |
| libretro core | Yes: Onion ships 100+ cores in RetroArch | Yes | An "OGM core" would need its own JS engine and renderer: the native runtime below, packaged differently |
| Native SDL binary | Yes: union-miyoomini toolchain; SDL2 ports draw through SigmaStar MI GFX | Yes, via PortMaster | A native OGM runtime (QuickJS plus a 2D renderer covering a subset of the SDK). Large, and it forks the engine |

**Conclusion.** Phaser and three.js games stop at the browser. The cheapest real path to the Miyoo is a constrained
2D game kind whose world, sprites and code fit a TIC-80 cart (draft E7). The native runtime and libretro core would
cover more, but they are large engine forks: revisit them only if the spike shows that players want more than the
cart limits allow.

## 3. What an OGM game needs to be exportable

What the code shows today: a game is a Vite build (`@gm/sdk/vite`). At start it calls `boot()`
(`packages/sdk/src/core/boot.ts`), which waits for the host's `hello` over the iframe bridge. Saves go to the cloud
API, with an IndexedDB outbox (`packages/sdk/src/saves/client.ts`). Assets are published per game
(`packages/gm-cli/src/publish-assets.ts`), and `gm assets export` already zips a game's assets and excludes anything
whose redistribution is not `free` (`packages/gm-cli/src/assets-export/plan.ts`, `restrictedReason`).

### 3.1 Asset bundling and the offline host

- **The game needs a host.** The export ships a small offline host page: the game frame, the controls overlay,
  gamepad and keyboard mapping and settings from `@gm/host`. It has no account, cloud, chat or editor. Without it,
  `boot()` never receives `hello`.
- **`file://` is the main technical risk.** Chrome blocks ES module scripts and `fetch`/XHR from `file://`. The page
  origin becomes `"null"`, which also breaks the bridge's origin check. There are two answers:
  - *Zip (first slice).* Build with classic (non-module) script output, and load assets through a small
    `fetch` shim that serves them from a bundled table of blob URLs. Give the bridge an explicit export mode that
    accepts the `null` origin for a same-document frame only. The same zip served over HTTP (itch.io) needs neither
    workaround, so test both ways.
  - *Single file.* Inline every asset as base64 (about +33%). That works for a 2D pixel game of a few MB but not for
    a three.js game with models and music. Offer it only below a size cap.
- **Credits ship in the export.** `credits.json` comes from the lock (`renderCredits`), and attribution licences
  such as ansimuz require it.

### 3.2 Offline save data

- Add a local-only mode to `SaveClient`: slots in IndexedDB, no network, no outbox. Exported games boot in that mode.
- Browsers scope storage by origin, and `file://` origins differ by browser: some share one origin across every
  local file, others isolate each file. Key the store by game id and build so two exported games stay apart either
  way, and test the target browsers.
- Moving saves between the hosted game and an export is out of scope for the first slice.

### 3.3 Controls

- No game change is needed: the offline host carries the same gamepad mapping and touch overlay. `gm check controls`
  (`controls-check.ts`) already verifies that a game declares its actions.
- Handheld check: Start and Select must reach the menu (Start = pause, Select = back). Android handhelds report
  them as standard gamepad buttons 9 and 8.

### 3.4 Screen sizes

- Handhelds are 4:3 at 640×480 or 750×560, and some are square (720×720). Export verification should run
  `gm look` and the play-area check at those sizes, as well as the phone and desktop sizes the gates use now.
- The retro cart kind (E7) is fixed at the cart's own resolution, and the handheld scales it.

### 3.5 Licence and rights checks

- The licence model already has the fields the gate needs: `audience` (`private` | `public`) and
  `redistribution` (`none` | `in-build` | `free`).
- **Proposed export rule.** An asset may ship in a shareable export only when its `audience` is `public` and its
  `redistribution` is `in-build` or `free`. Anything else blocks the export and names the asset and its pack; it is
  never stripped silently, because a game with holes is not the game. `NOASSERTION` always blocks.
- `in-build` packs forbid redistributing raw files. A zip makes files easy to extract, but no more than the hosted
  game already does (the browser downloads the same files). Treating a web build as a build matches how OGM
  publishes today. Write this reading down, and have Kevin confirm it per pack.
- Today's rows: CC0, `ansimuz-free` and `caseportman-royalty-free` are `public`. LimeZu, SmallScaleInt, Synty
  personal, Hat Tap, Sidetrax, itch-custom and Kevin-owned are `private`. A game that uses any of these private packs,
  LimeZu and SmallScaleInt included, can't be exported for sharing until D1 and D2 are settled.

## 4. Decisions for Kevin

- **D1: Personal copies.** Should a game with `private`-audience packs be exportable as a "for my own devices" copy:
  not shareable, its credits marked personal, and never uploaded? *Recommendation:* yes for Kevin's own instance,
  never for itch.io upload. Confirm per pack first, because some personal licences forbid copying to other devices.
  Until then, the gate blocks.
- **D2: Re-read the commercial licences.** LimeZu's commercial licence and SmallScaleInt are recorded as `private`.
  If their terms allow released games (most commercial asset licences do), changing those rows to `public` unlocks
  most of the catalogue. *Recommendation:* review the licence text with Kevin, one pack at a time, before E2 merges.
- **D3: Where the button goes.** The design is fixed, and the prototype has no Download action. *Recommendation:*
  put an icon-only Download item in the existing game menu ring (`aria-label="Download"`). Show the look to Kevin
  before building it.
- **D4: Miyoo go/no-go.** Accept a 240×136, 16-colour retro game kind for handheld export? *Recommendation:* run the
  E7 spike with one small game on Kevin's Flip and decide from the result.

## 5. Prior art

| Tool | Export targets | Lesson for OGM |
|---|---|---|
| Bitsy | One self-contained HTML file | Our single-file stretch goal. It works because Bitsy games are tiny |
| PICO-8 | `.p8.png` cart, HTML+JS, and binaries for Windows, macOS, Linux and Raspberry Pi | The cart format is why it runs on every handheld: the authoring limits *are* the portability |
| GB Studio | `.gb` ROM, web (HTML5) and Analogue Pocket `.pocket` | It reaches real hardware because the editor only allows what a Game Boy can do. This is the model for E7 |
| Construct 3 | Web with an offline option, NW.js desktop (paid plans), Android and iOS wrappers | Web-first. Its desktop and mobile builds are wrappers around the web export, which is our rank 1 plus wrappers |
| GDevelop | Web, desktop wrapper, Android, and one-click web hosting (gd.games) | Same pattern: wrappers around the web build. No retro hardware |

The pattern is clear. Web-first makers export everywhere a browser runs, and wrap it for desktop and mobile. Only the
tools whose authoring is limited to the hardware reach retro handhelds. OGM should do the first fully, and the second
only as a separate, opt-in game kind.

## 6. Risks

- `file://` restrictions (modules, fetch, `null` origin) can break games in ways the hosted build never shows. Verify
  every export by opening the real file in a browser, not only over HTTP.
- A rights mistake is a licence breach that cannot be undone once a file is shared. The gate must fail closed:
  missing rights, `NOASSERTION` or an unconfirmed row blocks.
- Export size: three.js games with models and music can reach tens of MB. Report the size before download.
- Exports go stale. An exported build does not update, and its saves are separate from the hosted game. Say so in
  the file name and the build id, not in helper text.
- The retro kind could become a second engine to maintain. Keep the spike to one template and one game, then decide.

## Sources

- Miyoo Mini Flip: SSD202D, 128 MB RAM, 2.8" 750×560 ([Notebookcheck](https://www.notebookcheck.net/Miyoo-Mini-Flip-New-pocketable-gaming-handheld-released-with-Game-Boy-Advance-SP-looks-improved-hinge-mechanism-and-Onion-OS-support.1142296.0.html),
  [RetroRanker](https://retroranker.site/devices/miyoo-mini-flip),
  [SteamDeckHQ review](https://steamdeckhq.com/news/miyoo-mini-flip-review/) on Onion support for the Flip)
- PortMaster runs on ROCKNIX, ArkOS, muOS, Knulli, AmberELEC and UnofficialOS, not stock firmware
  ([PortMaster FAQ](https://portmaster.games/faq.html)); Godot runs through FRT ([porting](https://portmaster.games/porting.html));
  device coverage ([Retro Game Corps guide](https://retrogamecorps.com/2024/07/12/portmaster-starter-guide/))
- Onion emulators, fake-08 by default for PICO-8 ([Onion docs](https://onionui.github.io/docs/emulators));
  TIC-80 on the Mini Plus ([TIC-80 handheld support](https://github.com/nesbox/TIC-80/wiki/Handheld-Support));
  libretro cores incl. EasyRPG and fake-08 ([core list](https://docs.libretro.com/guides/core-list))
- Native SDL2 on the Mini through MI GFX ([steward-fu sdl2](https://github.com/steward-fu/sdl2));
  toolchain walkthrough ([hello-miyoo](https://xk9274.github.io/library/miyoo/compiling/hello-miyoo))
- TIC-80 JS on quickjs-ng ([GameBrew](https://www.gamebrew.org/wiki/TIC-80_Switch), [Wikipedia](https://en.wikipedia.org/wiki/TIC-80))
- GB Studio ROM, web and Pocket exports ([build docs](https://gbstudio.dev/docs/build)); Construct 3 publishing
  ([manual](https://www.construct.net/en/make-games/manuals/construct-3/overview/publishing-projects));
  GDevelop ([Wikipedia](https://en.wikipedia.org/wiki/GDevelop))
