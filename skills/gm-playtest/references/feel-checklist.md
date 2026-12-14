# Feel, fairness and flow: the playtest lens

What a playtester asks of a playable round. Each question is answered from evidence (a frame-stepped clip, a still, the
tunables file) against the threshold in the skill named beside it; this file holds no numbers of its own, so a
threshold changes in one place. Name the technique in notes and tickets ("tiered hit-stop", "coyote time"), never
"make it feel better". Mark each question pass, fail, unchecked or n/a with a reason (a puzzle game has no coyote time).

## 1. Hit feedback (Sekiro, Monster Hunter, Smash Bros.)

Thresholds: `gm-game-feel` `references/feedback-tiers.md`.

- With every other channel off, can you tell a light hit from a heavy one by the hit-stop alone?
- Does a kill or finisher stop longer than a heavy hit, with a small camera push?
- Does a press made during the freeze still fire when it ends (buffered through hit-stop)?
- Does the target flash, get knocked away from the source, and does the shake settle back to rest?
- Do sparks or debris appear on the contact frame, and does the hit sound have a low body and a high crack that land
  on that same frame, without machine-gunning on repeats?
- Is the whole bundle proportional: an ordinary hit is not as loud as a finisher?

## 2. Controls (Celeste, Hollow Knight)

Thresholds: `gm-game-feel` `references/controls-feel.md`; input plumbing: `gm-input`.

- Does a jump pressed just after leaving a ledge still work (coyote time), and one pressed just before landing fire
  on the landing frame (jump buffer)?
- Does tapping jump give a short hop and holding it a full arc, with a fall faster than the rise?
- Does a head bonk on a corner by a few pixels slide past instead of stopping dead?
- Do start, stop and turn match the concept: snappy for precision play (Celeste and Hollow Knight reach top speed
  almost at once), weighty only where the concept asks for weight?
- Does the first visible response come on the tick after the input?

## 3. The hook (Vampire Survivors, Hades, Peggle)

Thresholds: `gm-game-feel` (juice for loops and combos), `gm-progression` cards `wave-director`, `draft-offer`.

- Do chained pickups rise in pitch and reset after a gap?
- Do music layers and upgrade effects grow at combo thresholds and fall back after?
- Do waves build, peak, clear and leave a short breather before the next build?
- Does each pick-one-of-three offer three choices that change the next minute of play, never near-duplicates?

## 4. Hidden player-favoring odds (Doom, Assassin's Creed, BioShock, Mario Kart, Resident Evil 4)

Thresholds: `gm-combat` `references/player-bias.md`, `gm-progression` cards `last-stand-grace`, `adaptive-assist`.

- In a hitbox debug scenario (never sent as evidence), is the player's hurtbox smaller than the sprite and the
  player's weapon and pickup boxes larger?
- Does the last sliver of health last longer than it shows, or a lethal hit leave a moment of grace?
- After repeated deaths at one spot, does the game ease quietly, and is that off in versus play between humans unless
  the creator picked it (a decision-inventory entry)?
- Are these rules listed in the playtest notes and the PR, though hidden from the player?

## 5. Tension, rhythm and never stealing control (Red Dead Redemption 2, League of Legends)

Thresholds: `gm-game-feel` (accessibility and the host), `gm-ui-hud`, `gm-progression` card `heat-meter`.

- Does damage show at the screen edge on the side it came from, not as a full-screen flash?
- When hit or at low health, does the audio and colour shift (a brief low-pass, desaturation, a heartbeat) and
  recover afterwards?
- Does a selection wheel slow time instead of pausing play, where the game has one?
- Do pickups and upgrades show on the spot plus a small corner banner, with no modal, no close-up for a routine event,
  and every interruption skippable with one input?

## 6. Frame rate (web and phone)

Thresholds and tools: `gm-performance` (`gm perf --frames`), `gm-game-feel` "Keep the frame rate", `gm-vfx` caps.

- Is there no hitch on the first hit, first effect, first sound and first outfit change (warmed during loading)?
- Does a 60 s stress scenario hold pacing (pools with hard caps, no allocation in the loop)?
- Does a throttled run play the same as an unthrottled one with the same seed (fixed step, interpolated render)?
- Does the quality tier step down under load without flapping, and can `?quality=` force a tier for testing?
