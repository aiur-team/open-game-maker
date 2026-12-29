# Effect craft: timing, readability, screen effects

What makes an effect read on a phone, with numbers to check against. Per-tier hit feedback (hit-stop frames, flash
frames, trauma, debris counts) is gm-game-feel's `references/feedback-tiers.md`; this file is the look of the effect.

## Three beats

Every one-shot effect has anticipation, impact and dissipation. Most of its life is dissipation; the impact is short
and the brightest.

| Beat | Share of the effect | What it shows |
|---|---|---|
| Anticipation | 0–20 % (none for a hit, most of a charge) | gathering motes, a glint, a ground mark where it will land |
| Impact | 1–3 frames at 60 fps | the largest, brightest, highest-contrast frame: white or near-white core |
| Dissipation | the rest | smoke, sparks and chips slow down (ease-out), shrink, darken toward the palette's dark end, fade |

Starting lengths at 60 fps (check by timeline, then tune):

| Effect | Length | Notes |
|---|---|---|
| hit spark | 8–20 f | brightest frame first; sparks along the hit direction |
| slash trail | 6–9 f | follows the weapon arc; gone before the next swing starts |
| explosion | 30–60 f | white flash, fireball, smoke that outlives the fire |
| pickup burst | 20–40 f | rises; colour of the pickup |
| heal or buff | 30–45 f | rises around the body, not over the face |
| status loop | 30–60 f loop, 6+ distinct frames | never a 2-frame flicker; vary loop starts per actor |

Pixel effects animate on twos or threes (20–30 fps sprite frames, as the pixelfx library does) while the game runs at
60; do not interpolate their frames.

## Read at phone size

- **Value first.** An effect must read in greyscale against the scene behind it: a bright core on a dark scene, a dark
  outline or smoke on a bright one. Check one still converted to greyscale.
- **Gameplay before decoration.** Hazards, telegraphs and enemy attacks outrank ambient effects in size, contrast and
  draw order. Enemy telegraphs use one warning colour across the game (preference `context-accent-colour`: one accent
  per context), and the player's own effects never use it.
- **Never hide what the player needs.** No effect covers the player's character, a hurtbox, the board
  (`data-gm-play-area`, gm-verify) or a host control. Big ground effects sit under actors; overhead effects stay small.
- **Silhouette.** A readable shape (star, ring, arc, column) beats a soft blob. A soft radial glow under a palette or a
  pixel finish turns into a hard disc: drop it and let the game's light carry the glow.
- **Palette from the game.** Take 5–7 colours from the game's art (dark to white) and pass them to the effect
  (`palette`); never a stock rainbow. Pixel games keep crisp, hard colour bands with no fuzz (preference `pixel-finish`).
- **Scale to the art.** Effect pixels match the sprite pixel size (`pixelSize` for Effekseer, the sprite scale for
  pixelfx); mixed pixel sizes read as wrong instantly. Never stretch an effect sheet to fit (preference
  `image-distortion`): render it at the size you need.
- **Never repeat identically.** Two copies of one effect side by side (a campfire on every ruin) read as copy-paste:
  vary seed, size, rotation, start frame, or clone a variant (gm-asset-variants).

## Screen-space effects

Full-screen effects are the costliest pixels on a phone (each one touches every pixel at device resolution) and the
easiest way to steal the screen.

- **Damage direction and low health:** an edge arc on the side the hit came from and a corner vignette with light
  world desaturation, never a full-screen red wash. Timings and strengths live once, in gm-ui-hud
  `references/feedback-hud.md`; this skill only renders them inside its cost rules.
- **Full-screen flashes:** at most three in any one second (WCAG 2.3.1); prefer an edge tint. Tier rules are in
  gm-game-feel.
- **Upgrades and pickups:** play on the spot or in a small corner toast (gm-game-feel); never a full-screen takeover,
  a forced close-up or a pause the player did not ask for.
- **Post-processing:** at most one full-screen post pass at `low` tier, and every pass named in the game's tier table
  (gm-performance). Bloom, blur and depth of field go through the game's renderer pipeline (gm-hd2d for HD-2D games,
  `gm-three/references/postprocessing.md`, `gm-phaser/references/filters-and-postfx.md`), never a second canvas per effect.
- `PlayerSettings.reduceMotion` (via `HostApi.settings`) turns off camera-moving and full-screen pulsing effects; the
  information they carried (direction, low health) stays as a static edge mark.

## Sources

- WCAG 2.2 SC 2.3.1, Three Flashes or Below Threshold: https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
- Xbox Accessibility Guideline 117 (visual distractions and motion settings): https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/117
- Jan Willem Nijman, "The Art of Screenshake" (INDIGO 2013): https://www.youtube.com/watch?v=AJdEqssNZ-U
- 2D VFX frame counts (community agent skill, used as a cross-check): https://skills.lc/claude-dev-suite/claude-dev-suite/claude-dev-suite-claude-dev-suite-skills-gamedev-2d-art-vfx-2d-skill-md
- Prior OGM research: `docs/research/2026-11-21-hd2d/particles.md` (pixel vs soft particles, caps), and the tools
  watchlist (`docs/research/tools-watchlist.md`: Pixel Composer, glsl-studies, xprite-phase, LutLight2D) for technique
  references only; none is adopted.
