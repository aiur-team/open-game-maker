# The held thing

While the creator holds a card over the arena or the level (dragged, or picked and aimed with the mouse, the keyboard or
a controller), or moves a placed thing of the arena, a game can draw the thing itself. Implement
`GameInstance.drawHeld(thing)`; that is the whole declaration.

- Draw `thing.prefab` (or `thing.asset`) at `thing.position` with the game's own camera, light and idle clip, marked for
  `over` and `refused`. Remove it on `dropped` and `cancelled`.
- Let it hang from the hand: a clip with the feet off the ground, a light sway behind the movement, and a short landing on
  `dropped` before its idle clip. Without `drawHeld` the editor's own picture sways a little. Leave all swinging out under
  `prefers-reduced-motion`.
- `thing.id` is the placed thing that is being moved. Take that one off its place until `dropped` or `cancelled`, or the
  creator sees two. The new layout can come before or after `dropped`.
- Return true only once it is drawn. On false (no model loaded, no floor) the editor shows its own picture.
- It is a picture, never an entity: keep it out of rules, collision, `serialize()` and the design.
- It needs `screenToWorld` (and the `editor.project` capability on the level), and `validatePlacement` answers for the
  level as it does on a drop.
- It is called up to once a frame: load models ahead and reuse one instance.

## What a drop means

Say it on the chip that holds the kind of thing, in `manifest.editorCategories`: `drop` is `always` (stays at that spot),
`once` (starts there once), `room` (may appear in that kind of room) or `test` (this test only). The game carries it
out. The editor shows no words for it yet.
