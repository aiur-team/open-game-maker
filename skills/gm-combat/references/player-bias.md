# Player bias

Close calls go the player's way, quietly. Every bias below is deterministic (seeded RNG from the runtime, state in
the save) and applies only in player-versus-world play. Player-versus-player stays symmetric: both seats get the same
windows and boxes.

## Hitboxes and hurtboxes

| Box | Size | Notes |
|---|---|---|
| Player hurtbox | 70-85 % of the visible body, centred on the torso | Clipped hair, capes and weapons never take damage. |
| Player weapon hitbox | 110-125 % of the drawn weapon arc | Extends a little past the blade tip and behind the swing start. |
| Enemy hurtbox | 100-110 % of the body | Easy to hit. |
| Enemy attack hitbox | 85-100 % of the drawn arc | Never larger than what the player sees. |
| Projectiles vs. player | 60-80 % of the sprite | Grazes miss. |
| Pickups | 120-150 % pickup radius | Kids' and phone games at the top. |

Debug-draw the boxes in a test-only overlay to check them in stills (never in a published build: gm-editor-tuning).

## Health bias and adaptive difficulty

These live in gm-progression's cards, one place for the numbers:

- `gm docs pattern last-stand-grace`: damage inside the last sliver is scaled down (Assassin's Creed and Doom count
  the last bit of health as more hit points); a hit that would kill from above the sliver leaves the player at its
  edge with a short invulnerable escape (BioShock).
- `gm docs pattern adaptive-assist`: one bounded assist level that rises after repeated failures of the same attempt
  and falls on clears (Resident Evil 4's hidden rank; Hades God Mode as the visible, opt-in alternative).

Combat-side rules for both: log the current assist and grace state in `probes()`, change numbers but never rules the
player learned, and never adapt in a mode that keeps scores or rankings. Whether to ship hidden assistance at all is
a creator decision (decision inventory).

## First shots miss

Ranged enemies that open fire on a newly seen player deliberately miss their first shot (BioShock, Assassin's
Creed, Luftrausers). It doubles as a telegraph. Use the runtime's seeded RNG for the miss offset.

## Sources

- Jennifer Scheurle's 2017 thread of developer hidden mechanics (reported by PC Gamer, GamesRadar and Game
  Developer): Assassin's Creed and Doom last-sliver health, BioShock low-health invulnerability and first-shot misses,
  System Shock's last bullet. All accounts trace to that thread; exact multipliers vary.
- Maddy Thorson, Celeste thread: "everything is fudged a tiny bit in the player's favor".
