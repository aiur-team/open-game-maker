---
name: gm-ui-hud
description: Load for any game HUD, menu, title/won/lost screen, prompt, toast or banner, damage or pickup feedback drawn on screen, readable game text, or UI art that must fit several sizes. Lays the game's own HUD around the host's platform HUD, safe areas and on-screen controls, keeps it minimal and readable, and owns the never-stretch image rule.
---

# Game Maker UI and HUD

Use `gm-design-loop` (mock → prototype → implement) for game screens and reusable UI, and `gm-glass` for OGM app chrome.
Follow the [gallery packaging and asset rules](../gm-design-implement/SKILL.md).

For core UI, the [source size gate](https://github.com/its-everdred/open-game-maker/blob/main/scripts/source-size.mjs) caps files at 500 lines, JS and TS functions at 100, and React components at 250.

## Two HUDs

The host owns the platform HUD: pause, saves, settings (sound and music volume, controls, text size, reduced motion), achievement toasts, bug report, and leaving the game; a game can never remove any of them (spec v0.4). Never draw, restyle, cover, or duplicate it. The game owns only what the game knows:
score, health, timer, objective, inventory, prompts, and its title, won, and lost screens. Pause is the host's: the SDK
stops the clock and calls `GameInstance.pause`, then `GameInstance.resume`; the game draws no pause menu of its own. Call `host.setInPlay?.(false)` on the title and the menus before a game and `true` when a game begins: the host opens its pause menu for a player who comes back only from play, and always if the game says nothing. Functional controls stay put (preference `preserve-functional-controls`).
On-screen controller buttons are the host's too (preference `controller-layer`): declare them through gm-input, never draw them. A game's own UI uses its game UI kit; the host layer drawn over games (`packages/host`: menu orb, pause, controls) uses the OGM UI library (`docs/design/ui-library.md`), and CI's UI library gate covers it.

## One model per player

Derive the HUD from game state as a `HudModel` per player: a flat record of strings, numbers, and booleans. Every game implements `MultiplayerHooks.hud`; a single-player game returns player 0's model, and in multiplayer each model
leaves out every other player's private fields. Render the HUD from that model each frame, not from scattered
gameplay calls, so the same model drives the screen, tests, and spectators. Keep HUD text in the design doc's strings. The editor takes the HUD away: mark its DOM root `data-gm-hud`; a canvas HUD draws nothing while `runtime.mode` is `edit` (`packages/sdk/README.md`, "HUD in the editor").

## Layout

Follow [image distortion guidance](references/image-distortion.md) for UI art and canvas sprites: 9-slice or a new asset at the slot's ratio, never a stretch. Before a new UI kit, panel or screen style, run `gm context`: extend the game's approved kit, never start a second one.
For fixed-resolution pixel-art canvases, use `fitIntegerPixels` from `@gm/sdk` inside a dedicated sized container. Render at the callback’s integer device-pixel scale and redraw after backing-store changes; dispose the handle on unmount. Verify the resulting scale at each viewport.

Read the `Viewport` from `HostApi.viewport.current()` on the `host` that `mount` receives, and follow
`HostApi.viewport.onChange`; it carries size, `dpr`, orientation, and `safe` insets. Keep every HUD element inside the
safe insets. Lay out against the manifest's `presentation.minLogical` reference size and scale uniformly from it;
anchor elements to corners and edges, never to absolute pixels of one device; set each element's origin to its anchor
so a longer string or a bigger `textScale` grows inward. Re-layout on every viewport change, including rotation.
A game that does all this on every screen, menus too, declares `safe-area` in the manifest's `capabilities`: the editor's
Play then runs it under the message bar, whose room is in `safe.bottom`. Without it the game's frame ends above the bar.
Declare it only after `OGM_TEST_GAME_BUILD=<dist> pnpm --filter @ogm/web e2e editor-message-bar --project phone` passes on
the build and its two pictures show nothing to press under the bar.

Budget the HUD to at most 25% of the screen and keep the centre clear for play. Play view has no host bar (core #688):
the host draws a glass Menu orb (50 px, 12 px inside the top safe inset) that opens pause, and Back top left on every
screen but the title and live play (preference `back-on-every-screen`; wiring in [menus](references/menus-and-motion.md#host-back)). The host's Back and Menu occupy the top-left and top-right; leave those corners clear:
a 140 × 80 CSS px zone top-right always (the review tracker can push the orb 60 px left), and 80 × 80 top-left. On touch screens the host's overlay
fills the lower-left and lower-right corners. Put score top-centre and prompts bottom-centre. Hide what does not matter
in the current state.

On phones the host's on-screen buttons must never cover important content. Keep a 140 × 200 CSS px zone clear in each
lower corner of the screen (170 × 230 on the button side when a control set has four or five buttons): no HUD element,
prompt, or tap target there, and frame the camera so the player, threats, and goals stay out of it. On laptops the
overlay is hidden; keep the same layout so a keyboard or gamepad player sees what a phone player sees.

A board game makes the board as large as possible and never covered: put the HUD beside the board on the axis with
spare room (a side column in portrait when the board is tall), mark the board `data-gm-play-area`, and pass gm-verify's
play-area gate (fill at least 0.90, offset at most 0.05).

## Minimal HUD, feedback without stealing control

Every element is persistent (always needed: health, score), contextual (shown when it matters: interact prompt, ammo
while aiming) or transient (fades on its own: damage, pickups, banners). Default to contextual and transient; a new
persistent element needs a reason in the ticket. Never freeze input or cut to a close-up for a pickup or upgrade: show it
at the spot and in a small corner banner. Directional damage arcs at the screen edge instead of a full-screen flash,
low-health treatment, banner timing and queueing, damage numbers and their caps are in
[feedback HUD](references/feedback-hud.md), with in-game hints. Menus, screen flow, UI motion and placeholder-to-live
transitions are in [menus and motion](references/menus-and-motion.md).

## Readable by default

The numeric floors (text, targets, contrast, captions, flashing, colour) are in [accessibility](references/accessibility.md).

- Text is at least 16 CSS px on a phone after scaling; multiply by `PlayerSettings.textScale` from
  `HostApi.settings.onChange`.
- Keep strong contrast against moving backgrounds: a solid or blurred plate behind text, not a thin outline alone.
- If the game draws its own button, primary targets are at least 64 px and secondary targets at least 44 px.
- Honour `reduceMotion`: no shaking, flashing, or sliding HUD; change values in place.
- Forward settings to `audio.applySettings`, apply `gameOptions` (SDK README: keyboard); `PlayerSettings.controllerLayout` is host-only.
- Pair numbers with an icon or word, never colour alone, and keep a message on screen long enough to read aloud.
- One accent colour per UI context; show state by shape, icon or opacity (preference `context-accent-colour`).
- No taglines, captions or helper sentences the creator did not ask for; icon buttons keep their words in `aria-label`.
- Captions never depend on hearing. Show the first of `sentences()` before calling `play()`, then let the `onSentence`
  callback move the caption. A rendered line plays nothing and fires no callbacks while audio is muted or locked, so
  keep its caption up and advance on a tap or a timer. Spoken lines play through `SpokenText` from `@gm/sdk/audio`.

## State inventory

List the game's screens before building them: title, play, paused, won, and lost. Paused is the host's dialog over a
frozen game; the others are the game's, and each needs a clear way forward (start, retry, next) reachable by every declared input. Build menus with `createMenu` (gm-input's Menus).

## Verify

- A screen with a board is ported by copying its code and passes `gm design compare` ([design-port.md](../gm-core/references/design-port.md)). For a screen with an approved design source, mark its artboard elements with unique `data-part` names. Register `reportParts` from `@gm/sdk` while the screen is mounted; return each matching part's current `{x, y, w, h}` in game-frame CSS pixels, projecting Three.js objects into that frame. Dispose the registration on unmount. Never list a host-owned screen (pause, settings, save, bug report, leave) in `review/decisions.json`: the look commands refuse it. The artboard must mark its copy of the host layer (menu button, back button, touch pads) with `data-host`, on each element or a wrapper, and name its fixed width in its viewport meta (`width=390`) so other sizes report as not-designed; record `settleMs` on a screen designed after a countdown or deal. Run `gm design parity` for the screen and fix every failing part and image score before review.
- Title: `gm run --viewport both --frames 0,2,5`. Its stills come from a fresh run; inputs do not reach them.
- Play, won, and lost: write one input script that reaches each, then `gm test --inputs won.json --ticks 900`
  replays it and saves `hud.png` on the phone viewport at that tick. Choose ticks past the script's last step.
- In the real app shell: `gm look shell --dist dist --out <dir> --tap 'Play' --mp4` captures every review viewport with
  the host's Menu, Back and controls drawn; it reports image distortion, board fill, and DOM HUD text under 16 px,
  below 4.5:1 contrast (3:1 large) against its worst background, or under a host control. Fix by raising the size,
  adding a plate or outline, or moving it out of the reserved corners. `gm check images` checks declared image slots
  statically; this shell gate reads the live DOM (canvas text is still checked by eye).
- `gm check` runs the play-area, distortion and HUD gates on a fresh build, plus `gm check images` (aspect-set slots, text
  size and contrast) and `gm check controls` (no game-drawn controller).

Look at every still: no clipped text, nothing under a notch, the centre clear, and the reserved corners empty.
`gm run` and `gm test` stills show the game alone, so an empty corner is the check. Host stills are off: after publish,
capture prod's buttons with `gm qa play-check`; on exit 75 twice, post the Play link and design image. Then gm-verify.
On the hosted build, the gm-qa journey `games/<name>/qa/journeys/hud-clear.json` reaches title, play, and a round end on
a phone with the on-screen buttons showing, and asks at each step whether a button covers the HUD, the player, or a goal
(Blobs' is in gm-qa's `journeys/blobs/`). Name the devices and screens it passed on; a won or lost screen it did not reach
is unchecked. Never claim every device.

## Reference

Anchors, other languages, the screen stack and loading are in [menus and motion](references/menus-and-motion.md). Open
`.claude/skills/gm-phaser/references/scale-and-responsive.md` or
`.claude/skills/gm-phaser/references/text-and-bitmaptext.md` only for engine details. The host contract wins when a
vendor reference suggests owning pause, settings, or device safe areas; the HUD model wins over its event-driven HUD.

A new style that no approved design decides: [new-look.md](references/new-look.md).
For a DOM HUD or menu, use impeccable (`gm-core` ([build-offline.md](../gm-core/references/build-offline.md)) sets its environment): its [craft floor](../vendor/impeccable/impeccable/reference/craft-floor.md) before building, `detect` for its rule check, then `critique` and `polish`.
The game's approved targets, the one-accent rule and the app's prototype palette tokens win over its suggestions. Leave the host's HUD alone.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § In-game UI and HUD skins](../gm-core/references/external-resources.md#in-game-ui-and-hud-skins).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm check`, `gm check controls`, `gm check images`, `gm context`, `gm look shell`, `gm qa play-check`, `gm run`, `gm test`.
