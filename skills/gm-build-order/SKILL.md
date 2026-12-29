---
name: gm-build-order
description: Use for '/gm-build-order', "make a build order of these improvements", or when a plan, research project or list of improvements for a game or for OGM must become ordered, worker-ready tickets. OGM's wrapper around aiur v1's build order, with the shared build-order method, v1's planner for waves, critical path, conflicts and cycles, and OGM's filing rules.
---

# gm-build-order

A wrapper. The method is [`build-order`](../vendor/everdred/build-order/SKILL.md), which aiur v1 keeps as its base; read it first and
follow it. aiur v1 (branch `v1` of `aiur-team/aiur`, component `group-build-order`, there called `/aiur-build-order`)
adds the planner and two steps. This page adds those and OGM's rules, nothing else. When v1 ships its own `SKILL.md`,
load that instead of `build-order` and shorten this page.

## 1. Prove the risky part first (v1)

Before cutting tickets, name the assumption most likely to sink the plan. Write the smallest end-to-end demonstration
that exercises it, what to observe, when to stop, and which work can go on meanwhile. It is the first ticket.

## 2. Prepare parallel work (v1)

Each ticket has one outcome, a role, its files or interfaces, true prerequisites and one acceptance example. Resolve a
shared type or file once, in its own ticket, so the rest can run side by side. Keep open questions apart from hard
blockers. Merge tickets that can't be checked apart. One ticket at the end checks everything together.

For improvements to a game, order by what a player notices per unit of work, with the risky proof and the shared pieces
first. A ticket that removes something counts like one that adds something. Every ticket names the moment it improves,
how the game is now, how it should be, and how that is checked by playing.
Name a new mechanic as `gm skills search --kind mechanic <words>` does; its roles are the ticket's first hints.

## 3. Check the graph with v1's planner

Write the pack as [planning-pack](../vendor/everdred/build-order/references/planning-pack.md) describes, then:

```sh
node .claude/skills/gm-build-order/scripts/order.mjs <pack>/graph.json
```

It loads the newest planner from aiur's `v1` branch (kept per commit under `~/.cache/ogm/aiur-order/`; offline it uses
the last one and says so) and prints the waves, the critical path, tickets that must take turns, gates, and tickets the
final check doesn't reach. A cycle or an unknown ticket exits 1 with the chain: correct the wrong link in the plan,
then run it again. Put its output and the planner's commit into `validation.md`. Never work out waves by hand.

## 4. File it the OGM way

- Search open and closed work first and extend it: `gh issue list --state all --search`.
- What only one game needs goes to that game's repository; what any game can use goes to core. Never name a private
  game, person or player in a public repository.
- One epic, tickets as native sub-issues, native blocked-by links for `depends_on`. Labels: `game:<slug>`,
  `area:<name>` and `role:*` hints from [roles](../gm-core/references/roles.md), and a priority. A ticket needs an
  area (`area:<name>`); a role (`role:<name>`) is the writer's hint. The implementer decides: first, and again when
  the problem turns out to be another one, compare the hint with the problem, then take, add or drop roles. Creator
  edits and labels: see "File it in aiur" in [planning](../gm-new-game/references/planning.md#file-it-in-aiur).
- Run `gm plan check --tickets <file> --game <slug>` on a game's tickets. File them without queueing; they start when the
  creator has seen the order, or already said that work may begin. A finished New Game conversation is that word: its
  unblocked children are queued at once.
- Write the ticket numbers back into the pack. Report the waves, the critical path, what comes first and why, and the
  open decisions. A taste question gets a recommendation and never blocks other tickets.
- Without tickets (the creator only wants the plan): stop after step 3 and hand over the pack.

Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool:
[Other tools](../gm-core/SKILL.md#other-tools).
