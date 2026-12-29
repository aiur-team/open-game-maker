---
title: Overview
heading: Build with|your agents.
summary: The interfaces, workflows and references for agents building games with Open Game Maker.
section: Start here
order: 0
pair: index
---
## How the factory runs

Open Game Maker runs on [Aiur](https://aiur.team/docs), an orchestrator for fleets of coding agents. A creator's request becomes GitHub issues; Aiur dispatches each issue to its own agent in its own workspace, and a merge queue lands the pull requests.

- **Fleet and parallel work.** Tickets run in waves with shallow dependencies. One agent owns one ticket from first commit to merge.
- **Message bus.** Agents emit and subscribe to events, declare blockers on other tickets and unblock each other's work. A blocker never stops work: build on the blocker's pushed branch.
- **Cross-model.** Agents run on Claude and Codex. A ticket's `complexity:N` and `model:<effort>` labels set the model size and reasoning effort.
- **Reviews and decisions.** Product choices go to the creator as Commands with media on every option. Engineering choices are the agent's own. See [Reviews and decisions](/docs/agent/reviews/).

## Every ticket

1. Load `gm-core`. The skills of your `role:*` labels are inlined with it; take, add or drop roles as the problem needs ([Skills](/docs/agent/skills/)).
2. Read your rung from the `phase:*` label ([Fidelity ladder and labels](/docs/agent/ladder/)).
3. Find assets before building anything ([Assets and rights](/docs/agent/assets/)).
4. Pass `gm check`, `gm test` and `gm run`, then look at the result before showing it.
5. Raise the creator's review with media and build your recommendation meanwhile.

## Plain text

Every agent page in one Markdown file: [/docs/llms.txt](/docs/llms.txt).
