# Camera, motion and the usual mistakes

Frames are 1/60 s ticks. Numbers are starting points: put them in `src/tunables.ts` and tune by outcome. Hits, shake
and sound are in [feedback tiers](feedback-tiers.md); acceleration, jump and forgiveness windows in
[controls feel](controls-feel.md); hitboxes, hurt state and i-frames in `gm-combat`.

## Say it with the right name

Use the name of the technique in a ticket, a prompt or a commit, with its number. "Make the camera nicer" gives a
different result every time; "deadzone 0.25 of the screen, look-ahead 1.5 tiles" does not.

| The creator says | Name it | Start with |
|---|---|---|
| the camera makes me dizzy, it twitches with every step | camera deadzone | still inside a centred box 25-30 % of the screen wide |
| I can't see what I run into | look-ahead | 1-2 tiles in the facing direction, eased over 20-30 f, back on a turn |
| the camera drags behind, or snaps | exponential smoothing | half the distance every 6-10 f |
| it moves like a robot, menus feel dead | easing | ease out, 9-18 f; a small overshoot only for playful things |
| it lands like a cardboard box | squash and stretch | 0.7 on landing, back to 1 within 9 f; up to 1.3 along a fast move |
| the enemies slide around on rails | steering: arrive and separate | slow down inside about 4 body widths, push apart under 2 |
| bullets go through walls | swept collision | test the path of the tick, not only its end |
| it plays faster on my other screen | fixed step | the SDK's `FixedClock`; nothing in the game counts drawn frames |

## Camera

1. **Follow the game position, then add effects.** Keep one stable follow position. Shake, zoom punch and look-ahead
   are offsets on top; adding shake to the follow position makes the camera wander off.
2. **Deadzone:** 25-30 % of the screen wide; in a side view 50-60 % high, so a hop stays inside. The camera stays still
   while the player is inside the box, and moves by exactly the amount the player
   goes past its edge. Smooth the target that comes out, not the player's position, or the view trembles at the edge.
3. **Bounds last:** clamp to the level after deadzone, look-ahead and smoothing. A level smaller than the screen is
   centred.
4. **Vertical:** follow a jump late or only after landing on a new height. A camera that goes along with each hop is a
   failed check ([platformer](platformer.md)).
5. **Pixel art:** round the drawn camera position to whole art pixels, never the stored one.
6. Aiming, spawning and collision read the follow position, never the shaken one.

In Phaser, the `side` preset in `@gm/sdk/camera` already sets a deadzone (30 % by 60 %) and a smooth follow. The
card is `gm docs pattern deadzone-camera`; 3D cameras, split screen and group framing are in [3D cameras](camera-3d.md). A fixed-screen game (a puzzle, an arena) needs none of this.

## Motion

- **Easing is for a known start, end and duration.** `t = min(1, elapsed / duration)`, then the curve, from a start that
  stays the same. For a target that keeps moving use smoothing or acceleration.
- **Which curve:** arriving things ease out, leaving things ease in, things that travel across ease in and out. Linear
  is for conveyors, timers and progress bars. No overshoot on a value with a limit (health bar, opacity).
- **Phaser's names:** something pops in `Back.easeOut`; a lively landing `Bounce.easeOut` or `Elastic.easeOut`, rarely;
  settles `Cubic.easeOut`; winds up `Cubic.easeIn`; goes from A to B `Sine.easeInOut`. three.js has no tweens: write the
  curve by hand, and use `MathUtils.damp` to follow something.
- **Smoothing that is the same at every frame rate:** `value += (target - value) * (1 - exp(-k * dt))`. A bare
  `value += (target - value) * 0.1` once per drawn frame is twice as fast at 120 Hz. In the fixed step it is fine.
- **Squash and stretch keeps the area:** the other axis gets `1 / scale`. Pivot at the feet, or the character sinks into
  the floor. The picture changes, the collision body does not. For pixel art prefer drawn squash frames: scaling
  breaks the pixels (`gm-sprite-animation`).
- **Anticipation costs response.** Wind-ups belong to enemies and heavy moves. The player's own jump and quick attack
  start on the tick of the press.
- With reduce motion: no squash, no overshoot, no look-ahead swing; the deadzone stays.

## The usual mistakes

Look for these first when a feature is there but still feels wrong.

| Technique | Mistake | What the player notices | Fix |
|---|---|---|---|
| Hit-stop | one global time scale | menus, timers and online play freeze too, or the stop never ends | freeze the fighters through `feel.hitStop`; count its own ticks |
| Hit-stop | asked for again on every tick of an overlap | the fight stutters | one request per confirmed hit |
| Coyote time | the takeoff tick still counts as ground and refills it | a second jump in the air | use the window up on the jump, refill only after a tick in the air and a landing |
| Input buffer | reads a held button | the character keeps bouncing | buffer the press, use it once |
| Input buffer | window too long | an action nobody wants any more | stay inside the table in controls feel |
| I-frames | only the blinking was built | the player blinks and still loses health | the damage rule decides, the blink shows it |
| I-frames | they stand in for "one hit per swing" | a slow swing hits twice, or a second enemy never does | each swing remembers whom it has hit; cleared for a new swing, not every tick |
| Hitbox | the sprite's rectangle | hits in empty air | own shapes, live only in the active frames |
| Shake | new random numbers every frame | a jitter instead of a blow | smooth noise, trauma squared |
| Acceleration | `dt` applied twice, or to a jump impulse | different speed on another device | speeds and accelerations times `dt` once; an impulse is set once |
| Fixed step | no limit on catching up | after a hitch the game races, then hangs | cap the ticks per frame and say what happens to the rest |
| Particles | a number per drawn frame | thin on slow phones, thick on fast ones | rate times `dt`, with a cap on living ones |
| Pool | old state left in a reused object | a bullet that is born hurt, or invisible | reset every field on spawn |
| Steering | full speed up to the target | units shake around the goal | lower the wanted speed inside the slowing radius |
| State machine | the game over, pause or name screen keeps the fight's state | fight buttons under a menu, input that does nothing | every screen is a state with its own control set (`gm-input`) |

## Prove it

- Same feel at 30, 60 and 120 drawn frames per second: run the same inputs and compare the probe trace; positions per
  tick must be identical.
- Camera: a `--timeline` of small steps left and right (the view stays still), a run (the way ahead is visible), a jump
  on flat ground (the view does not bob) and the level's edge.
- Each mistake above that applied gets a test that fails without the fix.

## Source

Ideas and several starting values: Nicolas Zullo, [Game Dev Cheat Sheet](https://gamedev-cheatsheet.com/) (read
2026-12-29; no open licence, so this page is written anew and copies none of its text, code or animations). Its live
animations are good to show a creator what a word means: [deadzone](https://gamedev-cheatsheet.com/concepts/camera-deadzone/),
[hit stop](https://gamedev-cheatsheet.com/concepts/hit-stop/), [coyote time](https://gamedev-cheatsheet.com/concepts/coyote-time/),
[squash and stretch](https://gamedev-cheatsheet.com/concepts/squash-and-stretch/). Where its numbers differ from our
tables, ours win: they are per tier and tested.
