# Feedback HUD

On-screen feedback for hits, danger, pickups and upgrades. This file is the one home of what the HUD draws: the
damage arc, low-health screen treatment, banners, floating numbers and the combo counter. Feel (hit-stop, flash on
the struck sprite, knockback, shake, coyote time, buffers) is gm-game-feel's; low-health grace is
gm-progression's; telegraphs are gm-combat's; heartbeat, low-pass and ducking are gm-audio's;
particles and sparks are gm-vfx's.
Add only feedback the scope names ("No obvious extras"); these are patterns and starting values, not features.

Values below are starting points from shipped games; put them in `src/tunables.ts`, pick from the range by the brief's
feel words, and judge them in the phone clip.

## Layers

| Layer | Examples | Rule |
|---|---|---|
| Persistent | health, score, timer in a timed mode | edges and corners only; at most 25% of the screen together |
| Contextual | interact prompt, ammo while aiming, boss bar while the boss lives | appears with its context, fades 150–250 ms after it ends |
| Transient | damage arcs, damage numbers, pickup banners, combo counter | fades on its own; never needs a tap to dismiss |

A screenshot of normal play should read as a game scene, not a UI comp. When a new element arrives, ask which layer it
is in and what existing element it replaces.

## Directional damage indicator

Show where a hit came from with an arc or wedge at the screen edge (or on a ring around the player in top-down and
isometric games), never a full-screen red flash.

- Aim it at the attacker's world position and keep re-aiming it while it shows, so turning toward the threat moves the
  arc toward the front (Halo 3 HUD spec, David Candland).
- Show about 1 s, then fade over 0.5 s (Halo 3: ~1 s plus a 0.5 s fade; mods and indie builds use 0.65–0.8 s fades).
  A new hit from the same source refreshes and re-aims its arc instead of adding one; cap at 4–6 arcs, oldest out.
- A hit from straight ahead dims its arc but keeps it (Halo 3 kept it so the player did not read "threat gone").
- Opacity or thickness scales with damage; colour may separate damage kinds (shield vs health) only alongside a shape
  difference (accessibility: never colour alone), and within the game's one HUD accent family.
- Hits with no source (falling, poison, starvation) get a short edge pulse on all sides, not an arc.
- Keep arcs outside the reserved host corners (SKILL.md); arcs in a lower corner sit above the 200 px band.

## Low health

A narrow band, not a screen takeover: start where gm-audio's heartbeat starts (25–30% health), strengthen toward 10%.

- Dark or tinted vignette in the corners at 15–35% opacity, pulsing at about 1 Hz with the heartbeat; light
  desaturation of the world only (never the HUD) up to about 40%.
- Leave the centre and the player fully readable: the moment of lowest health is when the player most needs clarity.
- The heartbeat and a brief low-pass on hits are gm-audio's; the HUD only syncs its pulse to the same cue.
- `reduceMotion` removes the pulse (hold a static vignette); a game with strong effects offers an intensity option in
  `gameOptions` (GTA VI ships one: "Player Status Effects Intensity").

## Pickups, upgrades and corner banners

Never steal control: no input freeze, forced camera move or full-screen card for a routine pickup or upgrade.

- Show the effect at the spot (gm-vfx burst, a +N that floats 24–40 px up over 600–800 ms and fades).
- Announce what changed in a small corner banner: icon plus at most 3–4 words, in from the edge in 200–250 ms (ease
  out), held 2–3 s (4–6 s when it carries something to read), out in 150–200 ms (ease in).
- Queue banners in one stack of at most 3 visible; merge duplicates into one with a count ("x3") and restart its timer
  in place; a higher-priority banner jumps the queue.
- The corner is the game's own: top-left under the Back zone or a side edge in landscape; never the host's corners or
  the lower control corners. Achievement toasts are the host's; send them as events, never as a game banner.
- A pick-one-of-three or other real choice pauses the run by design: that is a menu (menus-and-motion.md), not a banner.

## Damage and score numbers

- Spawn at the hit point, rise and fade over 500–800 ms; crits larger (1.3–1.5x) with a different shape or outline,
  not only a colour.
- Merge numbers hitting the same target within 100–150 ms into one running total.
- Pool them under gm-game-feel's pooling rule (allocate at scene start, hard cap, recycle the oldest); about 20–30 live
  numbers is a phone starting cap. Banners and arcs use the same pools.

## Combo and run-intensity HUD

A combo counter is contextual: it appears at 2+ hits, grows a step at each tier (scale pop 1.0 → 1.2 → 1.0 over
150 ms), and fades 1–2 s after the combo ends. Tier changes are where gm-audio's rising pickup pitch and extra music
layers hook in; the HUD fires the same tier event and does not play sound itself.

## In-game hints

Hints are short, optional and actionable, invited by a lightweight indicator; never forced lessons or approval gates.
They work only within the game's existing mechanics; a suggestion to change rules or tuning is editor coaching, never
a player hint (spec v0.4).

## Check

In `gm look shell --mp4` clips and `gm run` frame stills, step through a hit, a pickup and low health frame by frame:
the arc points at the attacker, the banner never covers the reserved corners or the board, nothing blocks input, and
live-number counts stay under the cap in the heaviest scene.
