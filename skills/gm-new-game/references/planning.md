# Plan: tickets, build order and queue

The second half of `gm-new-game` (merged from gm-new-game-plan, 2026-12-08): the same skill that ran the
conversation breaks the game into tickets, a build order and a queue with tracks. Whoever plans uses it: the New Game
agent, an automated tester planning ticket (mode below) or the Executor; steps only the Executor can run are in
**Executor steps** at the end. The parent issue is a planning record, never a worker ticket. The parent carries `request:new-game` and no dispatch label. Edits to an
existing game are single tickets and never use this skill.

## Inputs

The parent issue's public summary, its private context (the New Game form choices, spec from the conversation (`../SKILL.md`),
chat, voice transcript, attachments), the instance repo (`games/`, `packages/`), `gm-core`, the set skill for the chosen style, and
`resources.md`. Open questions still pending stay pending; plan around them. The New Game scope records the camera derived from the selected style card’s source pack; carry that value into the game plan. Pass it to `gm new --pov` for the game lock; descriptive camera names map to SDK IDs, with a generic 3D tag defaulting to follow. An undetermined camera stays unset until the pack has a usable tag. Do not ask a separate camera question.

## Pipeline

The whole order from design conversation to a running build (deep research ticket, plan, design loop, one Build Order,
lane workflows, aiur run) is `pipeline.md`; this page is its planning step.

**Briefs open with problems.** Every ticket body and brief opens with what was observed (symptom, what was tried, what
is known), then the diagnosis, done-when and rules (Kevin, 2026-11-19). Reconcile art vs. performance, controls vs.
device and quests vs. game state in the plan before anything is coded (spec v0.4). Never name the creator's private
references (games they mentioned in the private context) in public issues: describe the quality instead.

## Energy when cutting tickets

Read `gm energy --json` in the planner job workspace before cutting tickets and apply the same rule as `gm-core`; it
reads the job-start snapshot. The host Executor outside that workspace reads `/internal/jobs/by-ticket/<ticket>/bundle?fresh=1`
using that game's existing hook bearer, `X-OGM-Preview-Token` from the job workspace's `.gm/context/preview.json`,
and `X-OGM-Workspace` as the SHA-256 of that workspace's canonical path. Never log credentials. Save the secret-free
bundle in private scratch, and decode it with `gm energy --json --bundle <file>`; if unavailable use Unknown. Use
`binding` and service badges to explain the reason and reset.
Treat a missing binding or badge as unknown, not proof of a cap. If the command fails or has no reading, use the
Unknown rule. Set effort and model hints accordingly without choosing a provider or account.

| Ring | Save | Balanced | Best |
|---|---|---|---|
| Healthy | Lower effort; cheaper model hint; paid generation asks the Executor first | Default effort and default model; paid generation within caps | Strongest model, high effort; paid generation within caps |
| Limited | Lower effort; cheaper model hint; defer optional work; paid generation asks the Executor first; scope cuts via `gm decide` | Lower effort one step; keep the default model; paid generation asks the Executor first; propose scope cuts through `gm decide` | Keep model and high effort; paid generation asks the Executor first |
| Critical | Wait for the reset before new builds | Wait for the reset before new builds | Wait for the reset before new builds |
| Unknown | Use Balanced model choice and default effort; paid generation requires a known cap | Use Balanced model choice and default effort; paid generation requires a known cap | Use Balanced model choice and default effort; paid generation requires a known cap |

At Save, paid generation always asks the Executor first, including when Energy is Unknown. At Limited every preference
asks the Executor first for fal or ElevenLabs generation. Workers hand paid steps to the Executor in the workpad;
before any paid call, the Executor obtains a fresh Energy reading from an authenticated job bundle for that creator
and ticket and verifies the service cap. If the reading is unavailable, use Unknown. If aiur capacity is unavailable
or stale, wait for a current reading before paid generation. Verify the API and every fal runner use the same resolved ledger; otherwise wait. Serialize fal submissions sharing
that ledger with an exclusive `flock` on `<ledger>.energy.lock` (the configured `OGM_FAL_LEDGER` path, or fal3d's
default, plus that suffix). If `<ledger>.energy-hold` exists, wait; otherwise create this hold marker before the fresh
reading. Hold the lock for the entire fal3d run, including its final ledger write. Clear the hold marker only if it is confirmed that no paid
submission started or after a successful run and verified booking; otherwise leave it until the Executor reconciles
the uncertain submission. With a missing preference, ask
the Executor for approval before paid generation even if a cap is known. At Save or Limited, wait for
explicit approval before the paid call; a provisional choice is not approval. At Critical, wait for the reset before
any new build or paid generation; a Critical service also waits for its reset before use. If no reset is known, wait
with the reason. Unknown never starts paid generation without a known cap, even with approval. Use `gm decide` for player-facing scope choices with media; never ask the
creator about providers, spending, budgets or tooling. Propose scope cuts only through `gm decide`; never cut scope
silently. Never lower a quality gate or route around an aiur hold; wait with its reason. aiur alone chooses the provider
and account: Codex first, Claude reserved for the Executor, OpenRouter last resort. OGM provides effort and model hints,
not a provider choice.

## Automated tester planning

When a dispatched planning ticket names this mode (the builder files it as "automated tester planning mode"), follow
`tester-planning.md`: a bounded first-playable plan, children submitted through the host admission relay
(`../scripts/context.mjs`, `../scripts/child.mjs`), and `gm plan check --first-playable`. The rest of this page is the
full-game plan.

## Plan the whole game, prototype first

### Label tickets when filing

Every child ticket must carry a lane and its current prototype rung when filed. Creator-facing work, UI/UX
included (screens, HUD, menus, forms, title/loading/end screens, towns, settings, logos and thumbnails), starts at
`lane:creative phase:mock` and follows `gm-design-loop` (mock → prototype → implement), which sets the tool for each step; sprite rebuilds and variations use `lane:clone`. Keep the `phase:*` label in sync with the
deliverable and do not file implementation work for a creative ticket before the mock has creator approval.

The general rules for cutting tickets, typing dependencies, waves and the critical path are in `gm-build-order`;
this section adds what is specific to games.

### Start from the creator's first review queue

The scope job creates the first inventory and raises its first five to eight media-backed product decisions before it
finishes. At the start of planning, read that committed inventory and the private context; preserve its IDs, answers,
defaults, source summaries and asked status. Merge in the complete spec, settled decision log, open questions, and
planning discoveries. Do not wait until ticket cutting to give the creator a first queue. Render and validate the
merged inventory (`gm decisions render`; `gm decisions check --game <slug>`), then raise any newly media-ready open
decisions in batches of five to eight with `gm decisions raise <id>`. Never re-raise asked decisions or leave the
creator's queue empty while open decisions with real media are available. After each answer or provisional default,
read the private design-decision history, sync the chosen label into the inventory with `gm decisions answer <id> <label>`,
then render and run `gm decisions check --game <slug>`. Keep free-form creator wording private and store only a
privacy-safe answer summary. Run `gm plan premises` with the current issue list and decision history before dispatching
or revising tickets so the answer changes the plan.

1. **Architecture.** Lay out the game's skeleton before any ticket: folder layout under `games/<name>/`, the systems
   (input, player, world/map, entities, UI, audio, saves, progression), their interfaces and the seams where tickets
   meet. Prefer existing SDK modules, pack adapters and `packages/` code; note likely shared pieces, but do not promote
   anything that has not been built and proven yet.
2. **Flow diagram before any screen ticket.** File a flow diagram child ticket (`role:game-design`) in every game plan. Map the core, session and meta loops and the full navigation graph
   (every screen, transition, back path and multiplayer addition), each screen node carrying its target image, and
   get the creator's answers on its open choices: `flow-diagram.md`, template `flow-template.md`.
   Screen and gameplay tickets cite their node; use provisional decisions while the non-blocking approval Command is pending.
3. **Skeleton ticket first.** One small ticket creates the folder, the template, the system stubs with their
   interfaces, data formats and test hooks, so every later ticket edits its own files.
4. **Cut tickets by ownership.** Each ticket owns a clear set of files and one outcome a player can see or a test can
   check. Use only the lanes this game needs (gameplay, controls, characters and animation, enemies, maps and levels,
   UI and HUD, story and text, music, sound, voice, saves and progression, settings and accessibility, multiplayer,
   media (thumbnail, logo, trailer), polish, verification on iPhone Safari); state in the plan why any is left out. No fixed
   count: as many as the game needs, each completable by one agent in a few hours.
5. **Shallow dependencies.** Aim for depth 2–3: skeleton → parallel systems and content → integration and polish.
   Depend on interfaces, not on finished features. Avoid two tickets editing the same file.
6. **Systems and streams.** Group work into systems (combat, world, UI, audio, and others the game needs). Each system
   has a GitHub epic with native sub-issues and a matching aiur feature under the game epic, with a lane for each
   stream. Give the game epic and every feature its own Heroicon and hue, distinct from existing ones (`aiur-main epic
   list`, Executor steps). Before cutting a ticket, search open and closed work in every feature it touches, core's shared features
   included (controls, saves, OGM host, review), and extend or depend on it; split a cross-feature ticket so each
   piece sits in its own feature and lane, with shared engine work in core. Name the one system prototype child that will integrate the streams before filing them. Stream tickets own
   their distinct components; the convergence child owns cross-stream wiring and integration, not those components.
   Before dispatch and at every new round, compare planned work with in-flight and built work and
   record a build, extend, or fold verdict. If work overlaps, name one owner and carry useful files, assets and
   remaining scope into it. Each stream's creator-request ticket climbs `phase:mock` (`model:low`) to polish on the
   same issue, never with Review, Continue or Verify follow-ups; the rungs, the five stage activities inside them and
   the ticket rules are `prototype-ladder.md`. Plan with `build-order-template.md`,
   `examples/blobs-ladder.md` (one worked example) and `../scripts/check-ladder.ts`.
7. **Non-blocking picks.** Give every option its media and ship the recommended provisional choice while the
   creator decides. Silence is not approval. For feel, supply playable slices (`gm decide --playable
   <id>=<scenario query> --preview <id>=<captured PNG> --choice-kind gameplay`); incorporate later answers on the same ticket.
   Before queueing tickets, render and validate `docs/<slug>/decisions.json` with `gm decisions render` and
   `gm decisions check --game <slug>`. Every ticket body must list its IDs under `## Creator decisions` and carry a `Context:` line
   (gm-core, Context docs; create `docs/<slug>/CONTEXT.md` with the game's first plan); verify the
   tickets with `gm plan check --tickets <issues.json> --game <slug>`.
8. **Decision inventory (required).** The scope job has already committed an initial inventory before the New Game
   Finish action. Before queueing any ticket, merge into `docs/<slug>/decisions.json` and its
   `decisions.md`: every product decision the form choices, the conversation, the spec's decision log and open
   questions, and each ticket's spec hold (enemies, town, classes, loot, upgrades, inventory and HUD, bosses,
   biomes, audio, townsfolk, run structure, look), fine-grained, each with options, a recommendation and its
   sources. Options the packs already hold are lineups of the real assets. Nothing engineering-level. What the
   creator already settled enters as `answered`. Format: `../../gm-core/references/decision-inventory.md`. Update it
   in every re-plan and after each deep dive; a plan with no inventory is not a plan.

## Always audio from stage 1

Every new game's stage 1 includes audio concepts (music, sound-effect sets, an announcer, character voices; counts and
rules: `prototype-ladder.md`, "1. Concepts"), worked with `gm-audio` and `gm-voiceover`, laid on the stage 3
clips and wired into the stage 4 slices.

## Always a UI library ticket

Every game plan files one UI ticket (`role:ui`, blocked on the flow diagram) in the Build Order's standard tickets,
from the very start. It covers only the game's UI elements (buttons, text, panels, popovers, labels, HUD frames and
the like), not whole screens, and climbs the fidelity ladder like any creative ticket (mock → prototype → implement):
the first round offers the creator a few very different options, later rounds narrow them down. It ends with the
game's component library built up front: the components in the game's code, a gallery page that shows every
component with its states and variants, and `games/<slug>/design/ui-library.json` pointing at both, so `gm context`
hands it to every later UI ticket and agents reuse components instead of recreating them. Screen and HUD tickets
build from that library; a component they need and it lacks is added to the library first. Keep its HTML and local
dependencies in a dedicated gallery directory inside the game. The gallery ships in the game build and is accessible
to anyone who can access the build. Register gallery media in `assets.lock.json` with matching bytes, credits and
public-audience, redistributable in-game rights; do not embed media in HTML, CSS or scripts.

## Always a thumbnail, loading image and trailer

Every game plan files three media tickets in the Build Order with native blocked-by edges: the **thumbnail**
(`role:concept`, blocked on the look and any outstanding logo ticket), the **loading image** (`role:concept`, blocked on the look tickets)
and the **trailer** (`role:concept`, `role:audio`, `gm-trailer`, blocked on the gameplay tickets). What each must be,
capture and the refresh rule: [`game-media.md`](game-media.md).

For a logo chosen in New Game, use `logo.localPath` from the private context as the selected PNG. Design
the thumbnail and loading art around that image and keep their backgrounds free of title lettering.
If `logoStatus` is `pending`, refresh the context before handing off the media tickets. If it is `failed`,
plan title-free backgrounds and record that the selected PNG is unavailable. Keep the logo file private until
it is used as approved game media.

Write the game manifest’s games-list description in at most 30 characters; check that it fits completely on two lines on a narrow phone and run `gm check`.

## Evidence and review states

- **Foundation before replication.** Prove the risky base first (one assembled structure at the right scale, actors,
  depth and collision, movement and combat transitions, the physical interaction, saves) before tickets that multiply
  content built on it. A known-broken base is repaired, never copied. The first playable is that proof
  (`gm-playtest`, "What each playable rung must prove").
- Evidence per ticket: visual work `gm-verify`, playable work `gm-playtest`, reuse of approved work `gm context
  <ticket>`; review states and silence-is-not-approval: `gm-design-review`.
- Private context (references to other games, the player's words) stays in private storage for authorised agents;
  public tickets describe behaviour and acceptance only, with no commercial game comparisons.

## File it in aiur

Use the instance's Aiur Run/intake workflow for placement; OGM does not run a scheduler. At filing, mark whether each ticket needs the NUC asset library. Recommend both queue position and effort share from a compact view of current priorities, and ask the creator to confirm or reorder; never ask Kevin for per-machine percentages. Ask a brief clarification with visual options only when several targets are plausible and a wrong choice would cause substantial rework.

- Child issues in the instance repo, each linking the parent, with: goal, owned files, interface contract, acceptance
  checks, skills to load, assets chosen, the decisions it relies on (by id) and its flow node or loop. No raw player text: summaries only.
  Each body has a `## Creator decisions` section listing the inventory ids the ticket builds (or `none`), and each
  listed entry's `ticket` names it; an inventory entry no ticket lists is a missing ticket or a missing line.
- Create a GitHub epic per system and attach its stream and convergence tickets as native sub-issues. Create the
  matching aiur feature under the game's epic and assign each stream to its lane. Continuations stay in that same
  epic and feature lane. Use GitHub native blocked-by edges for dependencies and priority labels (prototype tickets
  `priority:1`).
- **An area on every ticket.** A ticket needs an area (`area:<name>`); a role (`role:<name>`) is the writer's hint.
  The implementer decides: first, and again when the problem turns out to be another one, compare the hint with the
  problem, then take, add or drop roles. Each child carries `game:<slug>`, its `area:<name>` and the `role:*` hints
  you are sure of, from `../../gm-core/references/roles.md` (a HUD ticket `role:ui`, a combat ticket
  `role:combat`; `gm skills route "<title and body>"` suggests them).
  Before queueing, and again after filing more children, run `gm plan check --tickets <file> --game <slug>` on the
  children you filed (each links the parent: `gh issue list --state open --limit 1000 --search "#<parent> in:body"
  --json number,title,labels`); other games' tickets are skipped, and it exits 1 naming each ticket with no game,
  two games, no area or role, or an unknown one. Fix the labels, never the check. The instance's aiur config maps
  the labels to skills: paste `gm skills config` (run from the instance root) into its `agent.skills`.
- Build Order: the parent issue is its root; every child appears in it with the right edges. When they are queued:
  `gm-build-order`, step 4 (the commands: Executor steps).
- Post the plan summary on the parent: architecture sketch, ticket list by lane, prototype set, and the inventory's
  counts by area with its link. The first batch of `open` decisions is the creator's first review queue.

## Deep-dive every ticket before implementation (always, unasked)

Once the high-level plan and the proposed Build Order exist, do not dispatch implementation yet. Run the deep dives
from the general `research-spike` skill (steps 3–5: one research agent per ticket, brainstorm → plan, woven specs,
tickets rewritten for a weaker implementer). Game specifics on top of it:

- Research tickets carry `kind:research`, the game's feature, epic, `game:<slug>`, `area:*` and `role:*` labels, and
  block their implementation tickets; library and asset tickets are already research and get no extra spike.
- Where research docs and woven specs go: `gm-research`, section 3;
  private detail stays in the game's private context and is referenced, never copied.
- Feature tickets are deep-dived when the decision they build on exists (`prototype-ladder.md`);
  mock work is researched up front.
- Each deep dive ends by adding the creator decisions its spec found to the inventory and to its ticket's
  `## Creator decisions`; a spec never settles one by itself.
- Give each research agent the game skills its lane needs (a biome ticket gets the set and asset skills, a combat ticket
  gets input and effects skills), and the rest by name only.

## Keep it moving

- Apply provisional defaults to open Commands after about five minutes; record them as decisions (origin: default)
  and set the inventory entry `defaulted`. A defaulted decision stays on the creator's queue: a later answer wins.
- When a decision changes (a late answer), find the affected tickets and merged code, then re-plan: edit open tickets,
  rework the affected feature tickets in place, revert only what the change requires, and message running agents (Executor steps).
  Answers that reach beyond the asking ticket, the pair-confirm pattern and the premise sweep:
  `answer-routing.md`.
- Schedule with the instance's normal limits and queue; small edits to other games may jump ahead of a large build.
- Every playable build that changes what the creator can do or see reaches them as a prototype review (play link,
  clip, works now, known limitations, 3–6 decisions to weigh in on; same reference), never as a bare "it's ready"
  (and never open the game for them). A published build with no review raised is the Executor's to raise that hour.

## Done

All children merged, the flow diagram in `design/flow/` matches the game, the game passes `gm check`, `gm test`, `gm run` and the spec's acceptance criteria, the parent
issue has the final summary, no inventory entry is still `open`, and reuse candidates are noted under `## Promote` for later.

## Executor steps

The in-app agent files tickets, epics and decisions through `gm` and GitHub; these aiur commands run on the host, so an
in-app planner writes them as `Executor:` lines in its workpad:

- `aiur-main epic list` before picking each feature's Heroicon and hue; `aiur-main feature create … --lane`,
  `epic add`, `feature add … --lane` for the systems and streams.
- `aiur-main build-orders <root>` to confirm every child appears with the right edges; `aiur-main --todo <n>` for the
  unblocked children; `aiur-main queue add|order` for their place in the build queue.
- `aiur-main message <ticket>` to tell running agents about a re-plan.
- Paste `gm skills config` (run from the instance root) into the instance's `agent.skills`.
