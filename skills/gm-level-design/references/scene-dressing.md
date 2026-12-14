# Purposeful room dressing

Give every room a purpose (storeroom, mine shaft, guard post, shrine) before selecting props. Record why each prop belongs; remove anything without a reason. Keep the combat floor, entrances, sight lines and player route open. Arrange props against walls or on the room grid in groups: one anchor plus 2–4 supporting pieces that tell the same story. Do not leave a prop alone in the middle of the floor. Vary rotation, material and texture before adding different object types.

Use these starting caps for each playable room, measured in walkable floor grid cells. Count every placed prop, including each member of a set, but exclude terrain, wall geometry, decals and necessary gameplay objects. A hero is a visual anchor or a complete set assembly; each assembly counts once against the hero cap, while its members count separately against the total cap. A set element is a rail, frame, well, gate or similar structure. Tune downward for narrow routes; if a scene needs more, explain the exception and inspect the phone still.

| Floor cells | Total props | Hero / set pieces |
| --- | ---: | ---: |
| 1–36 | 4 | 1 |
| 37–100 | 8 | 2 |
| 101+ | 12 | 3 |

Use set elements sparingly and only when complete and meaningful: a rail connects destinations, a frame supports a tunnel, and a well or gate belongs to the room. Do not scatter disconnected fragments. These caps apply to playable room dressing, not the dense wooded boundaries and off-map scenery in [dressing.md](dressing.md).

## Audit each generated layout

Export the **actual placed instances**, after generation and removals, to a JSON inventory. Coordinates use floor-cell units; include a room for every playable room, including empty ones. For each prop give a unique room-local `id`, `x`, `y`, `role` (`hero`, `clutter`, or `set`), and a nonempty `reason`. For each `set` instance also provide an `assembly` ID shared by its pieces, `links` containing the IDs of touching pieces in the same assembly (reciprocal; centres at most two cells apart), and `ends` naming its distinct real-world connections or functions (for example a rail destination, or the floor and tunnel supported by a frame). Empty arrays are valid for intermediate pieces. Set `complete: true` only after inspecting its connections and function in the actual layout. Count pieces separately. Example:

```json
{"rooms":[{"id":"store","purpose":"supplies","floorCells":36,"props":[{"id":"shelf","x":1,"y":1,"role":"hero","reason":"stores supplies"},{"id":"crate","x":2,"y":1,"role":"clutter","reason":"supply overflow"},{"id":"sack","x":1,"y":2,"role":"clutter","reason":"stored grain"}]}]}
```

From the game root run `node .claude/skills/gm-level-design/scripts/check-dressing.mjs <room-inventory.json>` using the installed skill pack. In a core checkout use `node skills/gm-level-design/scripts/check-dressing.mjs <room-inventory.json>` instead. It exits 1 for over-budget rooms, props with no neighbour within two cells, incomplete, disconnected or one-ended set assemblies; malformed or missing input exits 2. It prints the room and offending IDs. Fix findings or record a specific visual/gameplay justification. The inventory is an explicit audit: the script cannot infer missing instances, room purpose, wall alignment, path clearance, group semantics, or whether declared links and endpoints match the actual scene. Inspect those in the scene and verify the export against the generated placements; do not treat a clean report as visual approval.

Capture a phone-size still of each representative room beside its approved reference at the same view and scale. Inspect purpose, group coherence, set-piece completeness, sight lines and empty play space; record the inventory, command output, stills and any exceptions in the workpad.
