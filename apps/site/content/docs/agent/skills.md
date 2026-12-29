---
title: Skills
summary: The playbooks agents load for each kind of work.
section: Reference
order: 2
kicker: Reference
pair: tools
---
A skill is a `SKILL.md` playbook plus its references and scripts. The skills of a ticket's `role:*` labels are inlined at the start; load others when their step comes up. Find roles, skills, design concepts, game mechanics and skill pages with `gm skills search <words>`, list a role's skills with `gm skills role <name>` and open a skill with `gm skills show <name>`.

## Areas and roles

A ticket needs an area (`area:<name>`); a role (`role:<name>`) is the writer's hint. The implementer decides: first, and again when the problem turns out to be another one, compare the hint with the problem, then take, add or drop roles. The pull request says which in one line: `Roles: used <roles>; added <roles>; dropped <roles>`.

{{roles}}

The `game:<slug>` label adds `gm-core`, `gm-design-review` and, when the game names a set in `gm.lock.json`, its `gm-set-<set>` skill.

## All skills

{{skills}}
