# Pick the moment, name it precisely

A mock of an idle screen shows layout; a mock of the key moment shows the game. Pick the frame that proves the
pitch and describe it with named techniques, not "make the hit feel satisfying". Timings, tiers and how feedback is
built live in `gm-game-feel` (and `gm-combat`, `gm-vfx`, `gm-ui-hud`); this file is only what a still can show.

## Moments worth a mock

| Game moment | Freeze this frame | Name in the prompt |
|---|---|---|
| A hit lands | the contact frame | white hit flash on the struck sprite only, knockback pose leaning away from the attack direction, 6-10 debris particles flying along the hit direction, a small impact spark at the contact point |
| A heavy or finishing blow | the contact frame of a heavy | the same, plus the camera pushed in slightly and the surrounding action still (hit-stop freezes only the two fighters) |
| The player takes damage | the frame after the hit | a directional edge indicator on the screen side the attack came from, never a full-screen red wash; the health bar's lost chunk shown as a lighter trailing segment |
| Low health | any frame at about 15% health | the world desaturated, a dark vignette at the edges, the hero kept full colour |
| Pickup and upgrade | the instant of collection | an on-the-spot burst at the item, a small corner toast with an icon; play never stops for a modal |
| Combo or chain | mid-chain | a combo counter grown a size step, a VFX tier on the hero; for a puzzle game the cleared group mid-pop |
| Build choice (roguelite) | the pick screen | three cards side by side, icon-first, the play area dimmed but visible behind them |
| Wave pressure | the peak and the breather | many enemies closing from the edges; then a cleared screen with pickups scattered |
| Round end | win and loss | the result in one glance: big number or rank, one primary button, nothing else |

Every frame keeps the real HUD, the real camera and the controls the OGM controller layer would draw (icons, never
letters). Never hide or move the menu, pause or back control for a cleaner shot.

## What a still cannot show

Hit-stop length, shake, coyote time, input buffering, acceleration, rising pickup pitch, music ducking and the rhythm
of waves are timing. Never offer them as stills: offer playable options (`gm decide --playable <id>=<scenario>
--preview <id>=<png> --choice-kind gameplay`, rules in `gm-design-review`) or a short clip from a rendered prototype.
A mock may name the moment ("the frame where the heavy lands") so the prototype can rebuild it, but the numbers come
from `gm-game-feel` at the build step.
