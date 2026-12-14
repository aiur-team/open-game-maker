# Sources

## pixelcore

This skill takes its lessons from **pixelcore** by Shikhar, <https://github.com/xikhar/pixelcore> (an Agent Skill:
`skills/pixelcore/SKILL.md` and 16 references, read 2026-12-04 at the default branch's head). Closely adapted text:

- the laws in [SKILL.md](../SKILL.md) (reworded for packs);
- the spec template, the decomposition pass and its tables ([plan-and-spec.md](plan-and-spec.md));
- the ramp, mix-ramp, depth and emissive rules ([light-and-palette.md](light-and-palette.md));
- the motion laws and bands ([motion.md](motion.md));
- the checklist bands, look rounds, levers, critic pass and time traps ([checks-and-rounds.md](checks-and-rounds.md)).

The numbers are pixelcore's measurements on its own frames, not OGM measurements.

```text
MIT License

Copyright (c) 2026 Shikhar

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## What was dropped, and why

| pixelcore | dropped because |
|---|---|
| law 2, "no sprite sheets, no pre-drawn bitmaps; procedural only" | OGM games are built from asset packs first, so a game's pack sprite sheets are the target and the rule would forbid them. What carries over: we never paste art whose light disagrees with the scene, and references are measured, never used as textures |
| the WebGL2 engine and its API (planes, bakes, light env, kits, rigs, UI kit, input) | OGM games run on Phaser 4 or three.js with `@gm/sdk`; HD-2D light is gm-hd2d. Only the craft behind the API is kept |
| the Node scripts (round, shot, record, look, rigid, refkit, harness) | not vendored and never run here. Their checks are kept as bands judged with OGM tools or by eye, and the checklist says which |
| one global palette snap of ≤ 256 colours for the whole frame | pack tilesets are often not quantised (one isometric set has tens of thousands of colours). The palette rules apply to art we make and to effects over pack art |
| no outlines on world art | packs decide outlines (some use a darkened local rim, never a black line) |
| the gallery and style anchors, sound, image generation through fal | OGM mocks go through gm-image-mock's broker with pack refs; audio is gm-audio |

## Already in OGM (linked, not copied)

- Sprite standards: [pixel-standards.md](../../gm-sprite-animation/references/pixel-standards.md).
- The crisp finish: `pixel_finish_c.py` in [gm-sprite-forge](../../gm-sprite-forge/SKILL.md) and
  `preferences/pixel-finish.json` (#1338).
- Integer scaling: `preferences/pixel-integer-scale.json` (#1970); no stretching: `preferences/image-distortion.json`
  (#837).
- HD-2D light and Kevin's lighting taste: [gm-hd2d](../../gm-hd2d/SKILL.md).
