# Lighting design: light for play, the creator's taste, recipes, frame time

## Light for play first

- **The way forward is the brightest part of the frame.** Players walk toward light and contrast; a uniformly lit map
  gives them nothing to follow (Game Developer, *Level design: tricks of the trade*; Next Level Design). Put a light or
  a shaft pool at each exit on the critical path, on the landmark, and on things to interact with; leave dead ends and
  off-map a step darker.
- **Dark around bright, bright around dark** (Frozenbyte level-art wiki): the focal area has the highest value contrast
  and detail; the background is lower in both. A route with the same value as its surroundings fails.
- **Warm against cool.** Cool ambient plus warm local lights separates safe, inhabited places (lanterns, windows,
  fires) from the open world; keep one meaning per colour across the game (`gm-level-design`, colour language).
- **Never hide threats or the hero in the dark.** The hero stays crisp (depth bands keep it in focus) and readable at
  `low` quality; check enemies and pickups at `low` too.
- Do not overuse it: one or two lit cues per screen; a frame full of pools guides nowhere.

## The creator's taste (Kevin, HD-2D rounds 1–4, 2026-11-22; #1149, #1211)

- Several small god rays, never one big ray. They mostly stay in the top half of the view (`reach` ≤ 0.5) and light a
  patch of ground pixels (`pool`). They need not touch the ground.
- Rays are an event: random place, length and brightness (`cycle`, `chance`), rarer rather than constant, and only in
  some biomes and weathers (`shafts.when.biomes` / `when.weather`, set the scene's with `setConditions`).
- Drifting cloud shadows with sunny patches between them (`clouds.coverage`, `shadow`, `sun`).
- Depth-band blur with the hero crisp; pixel leaves plus soft motes on one wind; lantern- and sun-lit characters.
- He tunes lighting himself in the map maker's HD-2D panel now. A saved document is final: write it unchanged and never
  re-tune it (SKILL.md, "The creator's lighting panel").

`HD2D_FOREST_DEFAULTS` lighting is the daylight field or forest-edge recipe below (#1805). For other scenes start
from the matching recipe.

## Starting recipes (from Dusk Helm's tuned scenes; tune, then show before and after)

| Scene | Lighting values to start from | Seen in |
|---|---|---|
| Daylight field or forest edge | ambient `#e8f0ff` 0.85; grade temp −0.1, sat 1.0, contrast 1.1; shafts count 3, reach 0.5, width 0.05, pool 0.5, cycle 6, chance 0.5, intensity 0.15; clouds coverage 0.42, scale 0.55, speed 0.06, shadow 0.38, sun 0.4 | Open-Games `games/dusk-helm/src/features/fields/field.hd2d.json` (reach lowered to Kevin's top-half rule) |
| Golden hour | ambient `#ffd9a8` 0.8; temp 0.45, sat 1.1; shafts `#ffd38a` count 5–7, pool 0.7; clouds coverage 0.3, speed 0.02; haze `#f0d4a8` density 0.5; one broad warm fill light | `fields/field-golden.hd2d.json` |
| Dusk village | ambient `#5b6694` 0.34 (cool); temp 0.06, sat 0.88; shafts count 4, reach 0.55, intensity 0.24; lanterns `#ffa448` radius 170, intensity 0.85–0.9, falloff 2, flicker amount 0.35 rate 5 with distinct seeds; windows and doors `#ffc46b` radius 110–130 without flicker; campfire embers at the fires | `world/village-scene.json` (`hd2d`) |
| Interior, cave, dungeon (house) | ambient 0.2–0.35, cool; no shafts, or one from a hole in the ceiling; a flickering torch light at each junction and exit on the critical path (≤4 visible at once, the `low` cap); haze for depth | — |

Lights use scene coordinates of the target; at `low` only 4 lights draw, so the 4 nearest the route matter most.

## Frame time (shared with gm-vfx)

HD-2D and `@gm/sdk/vfx` share one 30 fps budget (`DEFAULT_FRAME_BUDGET`: 60 slow frames step a tier down, never up;
`gm-vfx`, Budget). Keep a lit scene inside it:

- Warm up before play, not on first sight: create the HD-2D scene (and any effect pipeline) behind the title or a
  loading screen and render a frame there, so shader programs compile before the player moves. In three.js,
  `renderer.compileAsync(scene, camera)` does this in parallel where the browser has `KHR_parallel_shader_compile`;
  call it with the real lights on, since hidden objects and other light counts compile different programs.
- Particles: emitter `density` scales cost; one scene rarely needs more than four emitters. Lights over the 4/8 cap are
  dropped, not queued.
- Measure on the phone profile with `gm perf --device iphone13 --cpu 4` and on a QA phone at `low`; record the fps.
  Deterministic captures pass `budget: false`.
