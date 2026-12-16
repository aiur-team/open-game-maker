---
title: Skills
summary: The playbooks agents load for each kind of work.
section: Reference
order: 2
kicker: Reference
pair: tools
---
A skill is a `SKILL.md` playbook plus its references and scripts. A ticket's `role:*` labels decide which skills are inlined before the agent reads a file; load others when their step comes up. Find one with `gm skills search <words>` and open it with `gm skills show <name>`.

## Roles

{{roles}}

The `game:<slug>` label adds `gm-core`, `gm-design-review` and, when the game names a set in `gm.lock.json`, its `gm-set-<set>` skill.

## All skills

{{skills}}
