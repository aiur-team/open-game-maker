# Art brief and prompt card

Image models follow named, observable properties and ignore praise. "Make it beautiful" gives the model's average;
"warm key from upper left, cool violet shadows, the hero the only saturated red on screen" gives a direction someone
can rebuild. Write the brief before the first generation and keep it in the round folder (`brief.md`).

## The brief: describe a system, not a mood

Settle each axis in words you could check on the image (after the art-direction reference in
DaedalGames/awesome-gamedev-agent-skills, `create-game-assets/references/art-direction.md`, adapted):

| Axis | Settle | Example |
|---|---|---|
| Camera | projection, angle, height, framing; it is the game's real camera | "2:1 isometric, 26.6° tiles, camera fixed, play area fills 90% of the phone width" |
| Shape | the shape language and what each shape signals | "round = friendly NPCs, spiky = hostile, square = interactive crates" |
| Silhouette | what must read at game scale | "every class tells apart as a black fill at 48 px tall" |
| Value | number of value bands, where the darkest dark and lightest light sit | "3 bands; the lightest value is the hero's chest and the HUD numbers" |
| Colour roles | accent, danger, reward, neutral, environment, UI, by hex | "#e8463c danger only; gold #f2c14e reward only; ground desaturated 30%" |
| Edge | hard pixel clusters, clean vector, ink line, painterly, soft bevel | "1 px dark-hue outline like the pack's sprites, no anti-aliasing" |
| Material | how stone, wood, cloth, metal, foliage, magic differ | "stone matte with 2 shade bands, metal one hard specular pixel" |
| Light | direction, softness, temperature, ambient, rim | "warm key upper left, cool fill, shadows go cool, never black" |
| Detail | where detail concentrates and what disappears at play size | "detail on the focal building; background props simplified" |
| Motion | the moment, pose and effect frozen in this frame | `moments.md` |

Write the pack's own facts into it from looking at the refs: pixel density, outline colour and width, shade-band count,
palette. A mock that looks better than the kit can draw is off-style.

**Readability conventions worth naming** (Valve, GDC 2008, "Stylization with a Purpose: The Illustrative World of Team
Fortress 2"): players must answer friend or foe, what is it, what does it carry at a glance; put the highest contrast
where the gameplay information is (TF2: the chest, where the weapon is held, gradient from dark feet to light chest);
shadows shift warm-to-cool instead of going black; pick silhouettes out with rim light; tell sides apart by hue,
value and saturation together, not hue alone. Keep the playfield and characters higher in contrast and saturation than
the backdrop so the action reads.

**Banned words in a prompt or brief:** beautiful, stunning, epic, cinematic, AAA, high quality, satisfying, juicy,
polished, "in the style of <living artist>". Replace each with the property it was hoping for.

**Standing creator taste to carry into every brief** (read the full rule before applying): natural environments with
smooth ground transitions and irregular rock clusters ([natural-environments](https://github.com/its-everdred/open-game-maker/blob/main/preferences/natural-environments.json));
crisp pixel finish with hard shade bands and material separation lines
([pixel-finish](https://github.com/its-everdred/open-game-maker/blob/main/preferences/pixel-finish.json)); one accent colour per UI context
([context-accent-colour](https://github.com/its-everdred/open-game-maker/blob/main/preferences/context-accent-colour.json)); controller buttons drawn as icons, never
letters, and only by the OGM controller layer ([controller-icons](https://github.com/its-everdred/open-game-maker/blob/main/preferences/controller-icons.json),
[controller-layer](https://github.com/its-everdred/open-game-maker/blob/main/preferences/controller-layer.json)); no AI toggles or markers in the game UI itself
([ai-asset-controls](https://github.com/its-everdred/open-game-maker/blob/main/preferences/ai-asset-controls.json)).

## Prompt card: baseline plus delta

Every option in a round shares one baseline block, byte-identical between runs; each option changes only its delta
block. Drift comes from rewording the baseline.

```text
USE: one in-game frame of <game> on a phone held upright, exactly what the player sees. Mock-up of a real game screen.
IMAGES: Image 1 = ground tiles from the game's pack: match their pixel density, outline and palette exactly.
        Image 2 = the hero sprite: keep its proportions and costume. Image 3 = the set's showcase render: match its
        camera angle, light direction and scale.
CAMERA: <from the brief>
BASELINE: <shape, value, colour roles, edge, material, light, detail lines from the brief>
HUD: <each element, its corner, its size; text in quotes, e.g. score "12,480" top right>
MOMENT: <the frame from moments.md>
DELTA (this option only): <the one axis this option explores>
AVOID: text outside the game UI, watermarks, borders, device frames, extra characters not in the refs.
```

- Name each ref by number and role (OpenAI's image prompting guide: "identify each input by number and purpose", then
  say how they combine). An unnamed ref is treated as loose inspiration.
- Literal UI text goes in quotes with its position; check spelling on the output.
- An edit passes the previous image as Image 1 and says "change only X; keep the camera, layout, every asset and the
  palette". One change per edit; restate the constraints if the result drifts. When drift appears, go back to the
  approved image, never keep editing a drifted one.

## Options that differ greatly

At most three options per screen ([mockup-options-max-3](https://github.com/its-everdred/open-game-maker/blob/main/preferences/mockup-options-max-3.json)), one option set
per screen ([review-one-pick-per-screen](https://github.com/its-everdred/open-game-maker/blob/main/preferences/review-one-pick-per-screen.json)). Give each option a
different delta axis or a different value on a big axis: environment, time of day and light, palette family, play-area
treatment, HUD shape and placement, character staging, framing. Ten tints of one scene are one option. Write the axis
each option explores in its caption so the creator's like or dislike teaches you which axis he cares about.
