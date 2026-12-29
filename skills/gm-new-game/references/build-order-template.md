# Ladder plan: <game>

Copy to `games/<name>/design/ladder.md` and fill it in from the spec and the flow diagram (rules in
`prototype-ladder.md`). Keep the five stage headings, their order and their Review and Roles lines; every stage table
has one row per feature in Features, with the same feature ticket title in every stage. Check it with
`node .claude/skills/gm-new-game/scripts/check-ladder.ts games/<name>/design/ladder.md`.

## Related work

Reused: <existing modules, pipelines, assets or none and why>
Overlap: <in-flight or merged work examined>
Verdict: <build, extend the named module or PR, or fold into #ticket>

For each system, name its GitHub epic, aiur feature, stream lanes and the single prototype child where streams
converge before filing the stream tickets.

## Systems

| System | GitHub epic | Aiur feature | Stream lanes | Convergence prototype | Streams |
|---|---|---|---|---|---|
| <system> | <epic issue> | <feature slug> | <stream lanes> | <prototype ticket> | <feature> |

## Features

| Feature | Flow node | Labels |
|---|---|---|
| <feature> | `<node>` | game:<slug>, role:<role> |

## 1. Concepts

Review: pick or reject per concept (about ten options with images or audio)
Roles: role:game-design, role:audio

| Feature | Concepts | Ticket | Decision |
|---|---|---|---|
| <feature> | <looks, characters, music, sound effects, voices> | <ticket> |  |

## 2. Dioramas

Review: "Keep this diorama, or change one of these?" (diorama beside concept)
Roles: role:3d, role:assets

| Feature | Diorama (engine, camera) | Feasibility gaps | Ticket | Decision |
|---|---|---|---|---|
| <feature> |  |  | <ticket> |  |

## 3. Rendered gameplay clips

Review: pick per clip (phone-ready MP4)
Roles: role:concept

| Feature | Clips (a few seconds each) | Audio on them | Ticket | Decision |
|---|---|---|---|---|
| <feature> |  |  | <ticket> |  |

## 4. Video to real gameplay

Review: play-then-vote cards beside the approved clip
Roles: role:gameplay, role:qa

| Feature | Playable slice | Scenarios | Ticket | Decision |
|---|---|---|---|---|
| <feature> |  |  | <ticket> |  |

## 5. Gameplay iterations

Review: play-then-vote per variant, one feature at a time
Roles: role:gameplay, role:qa

| Feature | Knob | Variants | Ticket | Decision |
|---|---|---|---|---|
| <feature> |  |  | <ticket> |  |

## Standard tickets

| Asset | Ticket | Roles | Blocked by |
|---|---|---|---|
| Flow diagram | <flow ticket> | game:<slug>, role:game-design | <skeleton ticket> |
| UI library | <UI library ticket; one role:ui ticket for the game's UI elements, see planning.md> | game:<slug>, role:ui | <flow ticket> |

## Game media

| Asset | Ticket | Roles | Blocked by |
|---|---|---|---|
| Thumbnail | <composed art-only scene; follow the Thumbnail rule in game-media.md> | game:<slug>, role:concept | <graphics/look and any outstanding logo ticket> |
| Loading image | <loading image ticket> | game:<slug>, role:concept | <graphics/look tickets> |
| Trailer | <trailer ticket; made with gm-trailer> | game:<slug>, role:concept, role:audio | <gameplay tickets> |

Record these as GitHub native blocked-by edges, not just prose. Refresh the affected media when the style or core gameplay changes.

## Build Order

```text
skeleton
├─ flow diagram
│  └─ UI library (mock → prototype → implement; ends in the component library)
├─ <feature>: one ticket (mock → prototype → build → polish)
├─ graphics/look (+ outstanding logo, if any) → thumbnail
├─ graphics/look → loading image
└─ gameplay → trailer
```
