# Prototype ladder

For creator-request ticket steps and effort, follow [gm-design-loop](../../gm-design-loop/SKILL.md).

Every new game is prototyped in five stages, in this order, with a creator review at the end of each one. Each stage
turns the previous stage's approved output into something closer to the real game: pictures and sounds, then a
diorama built from the kit, then rendered gameplay clips, then playable slices, then tuned variants.

Why: a one-shot build lets every lane guess at once. An approved painted mock was never reachable in-game and the build
shipped primitive geometry; nobody had checked whether the kit and the engine could reach the mock, or compared the
build with it. A stage that is only judged against the stage before it can never drift that far.

## The five stages

| # | Stage | What's made | Review (a Command in the deck, media on every option) | Roles |
|---|---|---|---|---|
| 1 | **Concepts** | Image, audio and art concepts: looks, characters, music, sound effects, voices (`gm-image-mock`, `gm-audio`, `gm-voiceover`) | Pick or reject per concept: images or audio on every option (how many: gm-design-review) | role:game-design, role:audio |
| 2 | **Dioramas** | Each picked image rebuilt as a diorama from real pack assets in the game's engine and camera; stills beside the concept, plus a feasibility list of what the kit can't match | "Keep this diorama, or change one of these?" (diorama beside concept) | role:3d, role:assets |
| 3 | **Rendered gameplay clips** | The approved diorama animated into short scripted gameplay videos (a few seconds each: a move, a clear, a chain, a round end) through the real renderer, with the picked audio | Pick per clip (phone-ready MP4) | role:concept |
| 4 | **Video to real gameplay** | The approved clips implemented as playable slices that look and sound like the clips; the video-to-game study and compare scripts make the side-by-side | Play-then-vote cards beside the approved clip (`gm decide --playable`) | role:gameplay, role:qa |
| 5 | **Gameplay iterations** | Tuned snippets (feel, speed, difficulty, modes) as playable variants | Play-then-vote per variant, one feature at a time | role:gameplay, role:qa |

One feature ticket carries the union of roles needed across its activities, plus `game:<slug>`.

## Steps and activities

`gm-design-loop` is the ticket mechanism (three steps on one ticket, moved by approval through the `phase:*` labels);
the five stages are the evidence a feature's rounds produce inside those steps. Each step keeps its tool (Kevin,
2026-12-02: mocks with Codex image generation, prototypes with Claude on a Claude Design canvas), so the in-engine
work of stages 2–4 belongs to the build step:

| Step (label) | Stage activities in its rounds |
|---|---|
| Mock (`phase:mock`) | 1 Concepts |
| Prototype (`phase:prototype`) | 2 Dioramas, canvas half: the concept composed from real kit sprites or renders, and the feasibility list; a greybox slice for gameplay |
| Build (`phase:build`) | 2 Dioramas in the engine (`gm-design-implement/references/scene-clone.md`), 3 Rendered gameplay clips, 4 Video to real gameplay, one round each |
| Polish (`phase:polish`) | 5 Gameplay iterations |

What each `phase:prototype` round delivers is in `gm-design-prototype`; each build round's rules are in
`gm-design-implement`, and every playable round runs the `gm-playtest` pass.

## Rules

- **In order, per feature.** A feature is a piece of the game the creator reviews on its own: a screen or a moment from
  the flow diagram (`flow-diagram.md`), such as the play screen, a chain, character select or the round end.
  A pending pick is non-blocking: proceed with the recommendation as provisional, never as approval. Features move
  independently: the play screen can be at stage 4 while character select is at stage 2.
- **A rejection loops back within the same stage.** The stage makes new options from the creator's words (recorded with
  `gm options reject`, so the rejected option never returns) and asks again. It never skips ahead or falls back a stage.
- **The approved output is the next stage's acceptance target.** A diorama is judged against its concept, a clip against
  its diorama, and stage 4 and 5 screens against the stage 3 clip and the stage 2 diorama, never against the stage 1
  concept.
- **A prototype answers one question.** Write three lines before building it: the question; *keep it if* (a new player does the
  main action without being told within about 30 s, and does it again); *drop it if* (it is only good after an
  explanation, or needs systems the scope does not have). Judge by those lines, not by the work that went in.
- **A slice promises one verb and one consequence**: what the player does, and what the game does because of it. Finish both
  before adding a second pair.
- **The flow diagram places every screen.** Each screen node in the session loop gets its feature ladder; a stage covers
  the screens on it, and each feature ticket names its node (`flow: round_end`).
- **Silence is a provisional default, never approval.** Commands get a provisional default after about five minutes, so
  a quiet creator never stops the ladder; the default is recorded as such and a later answer reopens what it touched.

## Stage by stage

### 1. Concepts

- Looks: at most three generated stills of the screen in the chosen kit that differ greatly (`gm-image-mock`; preference
  `mockup-options-max-3`, Kevin 2026-12-09: "3 max for mockups"). Characters: first
  ask how many the game starts with, then twice that many image cards, each with a name and a one-line personality,
  voted per item.
- Audio: about ten library music tracks by mood (`gm assets search --kind audio`), about ten sound-effect sets, an announcer and
  character voices (`gm-voiceover`: about ten voices per character, the same two lines in character, expressive). Library
  first; generation is samples only until the creator picks.
- `gm options check` against `design/feedback.json` before any option set goes out.

### 2. Dioramas

- **Feasibility first.** List every element of the picked concept (board frame, piece shape and material, background
  layers, HUD, character staging, effects) and map each to kit cards (`gm assets search`, card ids) and engine features
  (lighting, outline, particles, camera). Mark each one reachable, reachable with a variant (`gm-asset-variants`, a clone
  of an owned asset), or not reachable.
- Build the diorama from real pack assets in the game's engine and camera (characters from the kit's rigged models,
  posed on it). Anything not reachable becomes its own option in the Command with the closest kit choice, never
  silently replaced by primitives or a weaker look.
- The Command shows each diorama still beside its concept.

### 3. Rendered gameplay clips

- Script each clip in the real renderer from the approved diorama: a few seconds of one moment (a move, a clear, a
  chain, a round end, a character's win line). It is a rendered scene, not a playable build: positions are keyed, not
  simulated.
- Lay the picked audio on it: music, sound effects synced to land, connect and clear, announcer callouts, character
  lines on their events. Check sync frame by frame at the event marks.
- Encode phone-ready MP4s (gm-verify) and look at every one; the Command is one card per clip.

### 4. Video to real gameplay

- Implement each approved clip as a playable slice in the game's one codebase (a later slice adds to the earlier ones,
  never replaces them).
- **Scenarios.** The creator reaches the slice's moment in seconds from `?scenario=<id>`. Each slice declares its
  scenarios on the game module, `scenarios: { 'wave-3': ({ seed }) => save }`, where each function returns the game's
  save data for that moment (board contents, upcoming pieces, seed, opponent, which UI is on; a game may keep it in
  `games/<name>/scenarios/<id>.json` and return it from there). The SDK boots straight into it with a fixed seed and
  never writes the real save; review cards embed it, and `gm look shell --scenario <id>` verifies through it. A
  sandbox scenario lets the creator set the state up themselves. Player view only: a debug view, if any, is a
  separate scenario never sent as evidence.
- **Side-by-side.** Film the slice with the same moment as its clip and run the video-to-game study and compare
  scripts, so the slice is checked frame against clip, sound included.
- The Command is a play-then-vote card per slice beside its approved clip (`gm decide --playable <id>=<scenario
  query> --preview <id>=<captured PNG> --choice-kind gameplay`, a few seconds each with an optional `--lead-in`), never a link.

### 5. Gameplay iterations

- One feature at a time, about ten playable variants (URL knob values, so they are cheap) of the one value it is about (fall speed, rotate rules, chain timing,
  CPU difficulty, a mode), recommendation first.
- The build reads each knob from its URL (`?scenario=sandbox&speed=slow`, plus `lead_in=<move>` when given), so the
  scenario loader exposes the knob before the Command opens.
- Each variant keeps the approved stage 4 slice's scenarios and still matches the stage 3 clip and stage 2 diorama; a
  tuning that breaks the look is a stage 4 fix.

## Tickets

- File **one ticket per feature**, with `game:<slug>`, its `area:<name>` and the `role:*` hints of the table. Start
  it at `phase:mock` / `model:low`; approval advances the same ticket through prototype / medium, build / xhigh and
  polish / high. Rejection stays on the current rung. Never file Review, Continue or Verify follow-ups.
- Plan the evidence for all five activities in `games/<name>/design/ladder.md`; use the same ticket in every row for
  a feature. Research later activities when their inputs exist. Skeleton work provides scenarios and evidence folders.
- Every option carries media; decisions are non-blocking. Ship the recommendation while waiting, recording it as
  provisional, and apply later feedback on the same ticket. Each approved output is the next acceptance target.
- Run `node .claude/skills/gm-new-game/scripts/check-ladder.ts games/<name>/design/ladder.md`.

## Acceptance per stage

| Stage | Accepted when |
|---|---|
| 1 Concepts | Options that differ greatly (at most three looks, 2x roster, about ten tracks); each looked at or listened to; `gm options check` passes |
| 2 Dioramas | Every concept element mapped to card ids and engine features, or named as a gap in the Command; `request-mock.py --kind look --ref <shot> --ref <concept>` answered "matches" on every point; no primitive, placeholder or debug view |
| 3 Clips | Rendered in the real renderer; look-checked against the diorama; audio peaks below -1 dBFS and lands on the event marks frame by frame; phone MP4 looked at |
| 4 Real gameplay | `gm check`, `gm test`, `gm run` green; the `gm-playtest` pass done (every mode, feel and frame rows marked); each scenario opens to its stated state; the compare script's side-by-side against the clip looked at; iPhone Safari and sound listed unchecked until the creator plays it |
| 5 Iterations | Each variant opens from its scenario query with its knob applied; keeps the stage 4 slice's scenarios; still matches the clip and diorama |

Numeric checks (pixel counts, luminance, file sizes) never count as looking. A look check that fails is fixed, or the
gap goes back to the creator as a question; it never ships as "close enough".

## Reopening an earlier stage

Record superseding decisions and rejected options. Rework the affected feature on its existing ticket and carry the
new target forward; do not file revision or continuation tickets. Preserve merged work until its replacement lands.

Sources of the two rules on questions and slices: ideas from `prototype-fast` in
gamedev-skills/awesome-gamedev-agent-skills@184b72be (Apache-2.0, Copyright 2026 Abhishek Barali; licence in
`vendor/gamedev/`) and `vertical-slice` in ndragun92/gamedev-craft@3657dd66 (MIT, Copyright (c) 2026 Nemanja Dragun;
[licence](../../gm-core/references/licenses/gamedev-craft.txt)).
