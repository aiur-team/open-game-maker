---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-shipping/SKILL.md
  modified: "false"
name: gamedev-craft-shipping
description: "Plan scoped game production work, independent feature review, decision records and player-facing release notes. Use when preparing a milestone or handing a feature across contributors."
---

# Ship a change players can verify

**New milestone.** Name one outcome visible to a player, the platforms affected and the smallest demonstration that would prove it. Identify shared contracts such as saves, input actions and event names before dividing work.

**Existing release.** Compare against the last supported build or an identified baseline. Separate intended changes from incidental differences. Identify persistent data, compatibility risks and the recovery plan before applying migrations.

## Coordinate ownership

1. Give each work item a scope, owned files or systems, inputs, observable acceptance test and named integration point. Sequence edits to shared schemas or generated files. When working solo, keep the same boundaries between implementation and review. Planning assignments does not authorize delegation.
2. Record consequential decisions with date, constraint, alternatives, chosen trade-off and a reason to revisit. For example, reserve an established color for quest objectives and distinguish item tiers by shape. Capture why the choice matters to later work.
3. Design an independent check from the player's goal. Have a reviewer use the packaged build without a guided route when available. Otherwise replay from clean state with a separate checklist and describe it as a self-check. Include one adverse case and one unaffected path.
4. For persistent state, use disposable copies of supported old saves. Check upgrade, interruption, repeat load and the documented rollback or restore path. Never test a destructive migration against the only copy.

## Communicate the result

Separate verified changes, unresolved risks and checks that still need a device or reviewer. Write release notes in terms of what the player can do or notice. “The gate reopens after a retry” is useful when that path has passed. Include required player actions and affected modes. Omit unverified promises and internal implementation detail. Leave publishing to an explicitly authorized release step.
