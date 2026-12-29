---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-coop/SKILL.md
  modified: "false"
name: gamedev-craft-coop
description: "Design or diagnose multiplayer session continuity, reconnects, seat ownership, shared rewards and late joins in cooperative games."
---

# Restore a player to a consistent shared world

**New mode.** Establish the authority model, identity available across reconnects, seat reservation policy and which progress belongs to the player, party or session. Define what the remaining players can do while someone is gone. For couch co-op distinguish a disconnected device from leaving the party.

**Existing mode.** Trace a single interruption across the last acknowledged action, authority state, disconnect detection, rejoin decision and first accepted input. Use anonymous test identities and a private test session. Capture relevant state versions and item counts without collecting tokens.

## Define the rejoin contract

- Bind a seat through the project's trusted identity flow. Treat names, controller ports and transport IDs as temporary. Decide how to resolve duplicate connections, expiry and a legitimately occupied seat without evicting an unrelated player.
- Keep a single owner of input for each seat. Invalidate the previous connection generation when ownership changes. Reject stale commands even when a delayed client resumes.
- Restore a consistent snapshot with a revision, then apply subsequent ordered changes or take a newer snapshot after a gap. Reconcile inventory, health, quest flags, actor position and local UI before enabling input. Respect the project's prediction and rollback model.
- Record reward entitlement separately from delivery. Repeated delivery of the same transaction must have one effect. Define eligibility for events during absence. Avoid rolling the whole party back to one client's save.
- If host loss cannot be recovered, offer an explicit safe outcome and explain which progress survives. Do not promise migration the system cannot provide.

## Exercise interruption boundaries

Test disconnection before and after a reward commit, during a transition, after seat expiry and with the old client still sending input. Compare authority and each client after settling. Check that teammates can continue where intended, only one actor responds and currency totals reconcile. Return a state table and distinguish simulated participants from a real network test.
