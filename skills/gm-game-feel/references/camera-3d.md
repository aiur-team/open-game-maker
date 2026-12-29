# 3D cameras, split screen and framing a group

Load for a third-person, first-person or shared 3D camera, for split screen, and for a cut or blend between cameras.
Deadzone, look-ahead, smoothing and shake are the same in 2D and 3D and live in
[camera and motion](camera-and-motion.md).

## Start with the SDK rig

`createRig(view, '3d', { three: deps })` from `@gm/sdk/camera` gives `follow`, `orbit`, `fps`, `iso`, `topdown`,
`side` and `fixed`. The rigs read the `look` action, clamp the pitch and turn `move` to the camera's direction
(`mapInput`). Write your own camera only for what a rig can't do, and say in the pull request what that was.

| Want | Set |
|---|---|
| a wall never comes between camera and hero | `occlusion: 'collide'`, and `userData.occluder = true` on each wall |
| the wall fades, the camera stays | `occlusion: 'fade'`, same tag |
| the front wall sinks (iso, dolls' house) | `occlusion: 'cutaway'`, same tag |
| one camera per player | `RigSet`: one rig per `playerIndex` |

Only tagged objects count. An untagged wall is the usual reason that a camera looks through it.

## Third person

- Orbit a point at shoulder or head height, not the feet: the hero stands in the lower half and the way ahead is free.
  Attach a target whose `position()` returns that point.
- Yaw turns freely. Clamp the pitch, or the picture flips over the top. The SDK clamps at ±81°; an own orbit camera is
  comfortable from about 80° down to 45° up. Tag the ground as an occluder too, or a low camera goes under it.
- **Pull in fast, let out slowly.** Cast from the hero to the wanted camera position and stop 0.2 units before the first
  hit. Smooth only the way back out: a smoothed way in shows the inside of the wall for some frames.
- Aiming comes from the camera's direction, the shot from the weapon. Cast from the camera to find the aimed point, then
  from the weapon to that point, or shots miss at close range.

## First person

- Yaw turns the body, pitch only the head. Turning the body with the pitch tilts movement into the ground.
- No roll, and no head bob with reduce motion.
- Never smooth the look itself: smoothing there is input delay.
- Mouse look goes through the host's input like every other device (`gm-input`); sensitivity is a player setting.

## Several targets in one picture

1. Take the box around all living targets, plus a margin of about 15 % on each side.
2. Aim at its centre. Zoom (2D) or distance (3D) follows the longer side, measured against the screen's own ratio.
3. Clamp both ends. At the far end the smallest hero must still be readable on a phone; what happens after that
   (a leash, a pull to the group, split screen) is a design decision.
4. Smooth centre and zoom apart, the zoom slower. A target that dies leaves the box over 0.5-1 s, not at once.

## Split screen

- One camera and one part of the screen per player. Phaser: `this.cameras.add(x, y, width, height)`. three.js:
  `setScissorTest(true)`, then `setViewport`, `setScissor` and `render` for each, with the camera's `aspect` set to its part.
- Each part draws the scene again. Measure it with `gm perf --frames` before promising four parts on a phone.
- Each player's HUD belongs to their part; the host's buttons stay where they are.

## Cuts and blends

- A cut or a teleport sets the smoothed position to the new one at once. Otherwise the camera flies through the level.
- A blend runs from a fixed start to a fixed end over a known time, easing in and out, and any input ends it. It
  always gives control back, also when it is skipped or the target is gone (`gm-progression`
  [recovery](../../gm-progression/references/recovery.md)).

## Order in the frame

Simulate, take the drawn (interpolated) position of the target, move the camera, solve the wall, then add shake last as
an offset. A camera moved before its target trails one frame behind and trembles.

## Check

- Walk the hero along a wall, into a corner and under a low roof, turning all the time: no frame shows the back of a wall.
- Look straight up and straight down: nothing flips.
- Teleport and restart: the first frame is already right.

Source: ideas from `camera-systems` in gamedev-skills/awesome-gamedev-agent-skills@184b72be (Apache-2.0, Copyright 2026
Abhishek Barali; licence and list of changes in `vendor/gamedev/`), rewritten for the SDK rigs.
