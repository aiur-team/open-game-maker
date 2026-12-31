# The rings under selected things

The editor marks each selected thing with a ring. Laid over the finished picture, it covers the feet. A game that draws
the ring on its own floor has it under the feet, as on the boards. Implement `GameInstance.drawRings(rings)` beside
`worldToScreen(id)`; that is the whole declaration.

- Each call holds every ring there is now. Draw these and no others; an empty list means none.
- Draw a ring at the feet of the thing with that `id`, after the floor and before whatever stands in front. It follows the
  thing by itself: the editor says nothing when the thing moves.
- With `at`, the thing is in the creator's hand: the ring's middle is at that point of the frame, 0..1, and can be outside.
- `width`, `height`, `line` and `color` come from the editor, so that a ring reads the same in every game. Sizes are CSS
  pixels of the frame, without the creator's zoom. A flat picture draws an ellipse of `width` by `height`. A real floor
  takes a circle that is `width` across on the screen, laid flat, and ignores `height`.
- The rest of the look is yours, such as a glow. `locked` is dashed in the editor; `refused` is a spot the game won't take.
- Return true only when every ring is drawn that has a thing in view. On false, or when it throws, the SDK calls it once more
  with an empty list and the editor shows its own rings.
- A picture only: keep it out of rules, collision, `serialize()` and the design. The SDK empties the list before a run.
- It is called up to once a frame while something is carried: reuse the meshes or sprites.

The handles, the lock and the message button stay the editor's.

Check it in the editor: place a thing in front of a wall and one behind a prop, select both, drag one over a wall, then
press Play. There is never a second ring over the picture.
