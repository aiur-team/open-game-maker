# Living water and light

Read this when a pixel scene has open water, or when its light, rain or night should come from the scene and not from
the paint. Two parts: water for the game itself (any engine, runs on a phone), and a Wet Pixels stage in Godot for
films, trailers and looks to copy. What made the difference was proven on a river scene in an isometric pixel game.

## Water in the game

Rows of short even lines read as a pattern, not as water. Real water has a current, wind and a shore, and each one
breaks the pattern in its own way. Work per art pixel, never per screen pixel.

**Maps, built once per scene from the painted water:**

| Map | How | What it is for |
|---|---|---|
| Distance to the bank | two chamfer passes over the open water | shallow to deep, the shore line, calm edges |
| Current | potential flow: fix a level at the river's two ends, let every cell average its neighbours, banks and stones as walls; the slope is the speed | follows the course by itself, faster in narrows and round stones, still in bays; a lake without ends has none |
| Wake | trace the current downstream from the shoulders of every stone, fading | broken foam behind stones |
| Mirror | every standing thing drawn upside down from its own foot line, hard alpha | reflections |

Do the maps in short slices (about 6 ms, then let the game draw), or walking into the scene freezes it.

**The surface, in this order:**

1. Start from the painted water colour. Everything after is a few whole steps of it, and one light colour.
2. Move the pattern along the current in two copies half a cycle apart and fade between them (Alex Vlachos, "Water Flow
   in Portal 2", SIGGRAPH 2010). Shift the cycle from place to place with slow noise, or the whole river pulses.
3. Draw the pattern long where the current is fast and flat where it is calm. Use noise of several sizes, never sines
   in one direction.
4. Let wide, slow patches of wind decide where it glitters. Smooth water between them is what makes the rest read.
5. Trough one step darker, crest one step lighter. The bright pixels go only on the far edge of a crest, one or two
   pixels thick, broken by fine noise. A lit outline all round a crest looks like cells, a filled one like floes.
6. Reflections next, moved by whole pixels with the same waves and torn where a crest passes. Under half strength.
7. The shore line changes width and breaks. A steady white line round every bank is the second thing that looks fake.
8. Wakes, then rings: flat ellipses twice as wide as high, where the hero steps and under rain.

**Drawing it:** render the water into a texture at art-pixel size, about 12 times a second, only the part in view, and
show that texture scaled up. It sits on the pixel grid by construction, moves in steps like the sprites, and costs a
fraction of a full-screen shader. Halve the rate when the game runs under 30 frames a second. Without shaders, show the
painted water.

**Order of layers:** ground and painted water, then the moving water, then lilies, reeds and flat plants, then what
stands. Foam drawn over plants is the usual mistake.

**Wind is summed up, not multiplied:** add `wind × time since the last frame` to an offset. `wind × total time` makes
the whole river jump when the wind changes.

Look at it in motion, at full size and at phone size, next to the old water on the same walk.

## A Wet Pixels stage in Godot

[Wet Pixels](https://github.com/DeadInternetStudios/wet-pixels) (MIT, 0.2.0 alpha) turns flat sprites into standing
cards on a wet floor with lamps, shadows, bounce light, reflections, rain and snow. Use it for a film or to find a look.
It has no Phaser version, and nobody has measured it on a phone.

Read the code before running it and pin the commit:

```sh
git clone https://github.com/DeadInternetStudios/wet-pixels && cd wet-pixels
git checkout 68471a99ae86a81ebef5d671bae8ee5d6cd2933c
```

[scripts/living_water.py](../scripts/living_water.py) turns a flat scene (ground, water mask, sprites with positions;
the format is at the top of the file) into a stage with an open river. `WET` below is the
repository's `skills/pixel/scripts` folder; Godot 4.8 with the GL Compatibility renderer.

```sh
gm py -- skills/gm-pixel-art/scripts/living_water.py plan scene.json OUT
PYTHONPATH=WET python -m wet_pixels stage OUT/stage.json -o OUT/project
gm py -- skills/gm-pixel-art/scripts/living_water.py maps OUT DRY WET_MAP OUT/project
```

The script is tested on made-up art up to the maps. The film it came from used an earlier version of it, so look at the
first frame Godot draws before you rely on it.

What its README does not say:

- **30 cards.** The shader holds 32 faces and wall and floor take two. Group things that do not overlap and share a foot
  line; `plan` does this and prints how far any foot line is off.
- **One foot line per card.** A card mirrors about its own bottom edge. Two things at different depths on one card
  reflect in the wrong place.
- **One wetness for everything.** The stage has a single wet value. For a river, compile it dry and wet and mix the two
  surface maps by the water mask; `maps` does this.
- **Own ripples.** The built-in ripple repeats in even lines. Give `slope_map` on each face's material your own frames.
- **Reflections fade too soon for large sprites.** `stage.gdshaderinc` line 534 fades between 8 and 145 pixels of path,
  which fits small sprites. Raise 145 to about twice the height of the tallest thing.
- **Take painted shadows out of the sprites**, or every thing has two. `plan` drops soft dark pixels.
- **Daylight is dimmer than it looks:** the lamp defaults are made for night. Raise the surroundings first, the sun last.
- **No snow over a river.** Snow turns the water white too.
- **Cost:** on a desktop card (RTX 4080, 720×1320) everything took 32 ms, without shadows 6.5 ms, without reflections
  31.8 ms. Shadows cost most, reflections almost nothing: switch shadows off first.

Keep its licence notice with anything copied from it: [sources.md](sources.md#wet-pixels).
