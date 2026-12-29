# File a game's tickets in aiur

Open when a plan's tickets are cut and must be filed, labelled and placed.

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
  you are sure of, from [roles](../../gm-core/references/roles.md) (a HUD ticket `role:ui`, a combat ticket
  `role:combat`; `gm skills route "<title and body>"` suggests them).
  Before queueing, and again after filing more children, run `gm plan check --tickets <file> --game <slug>` on the
  children you filed (each links the parent: `gh issue list --state open --limit 1000 --search "#<parent> in:body"
  --json number,title,labels`); other games' tickets are skipped, and it exits 1 naming each ticket with no game,
  two games, no area or role, or an unknown one. Fix the labels, never the check. The instance's aiur config maps
  the labels to skills: paste `gm skills config` (run from the instance root) into its `agent.skills`.
- Build Order: the parent issue is its root; every child appears in it with the right edges. When they are queued:
  [step 4](../SKILL.md#4-file-it-the-ogm-way) (the commands: "Executor steps" in
  [planning](../../gm-new-game/references/planning.md#executor-steps)).
- Post the plan summary on the parent: architecture sketch, ticket list by lane, prototype set, and the inventory's
  counts by area with its link. The first batch of `open` decisions is the creator's first review queue.
