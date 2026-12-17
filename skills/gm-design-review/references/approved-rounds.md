# Review evidence and approved work

## Answer the ask

Read the original message and every per-item note. Quote Kevin verbatim and link the source. Pair each request with the
change and the still, clip or playable moment that shows it. Carry earlier unresolved requests forward. For a staged
PR-look card, fill in `creator_feedback.source` and `creator_feedback.answers[]` with a `quote` and `response` for each
request. Run `gm review card-check <card.json> --games-root <trusted-open-games-checkout>` before delivery. The Executor
sends a round back when its quotes are stale or a request is unanswered.

## Compare with the approved round

Start from the [approved state and media](../../gm-core/references/decision-inventory.md#approved-state-and-media) in the
game's decision inventory. Use the same scenario, viewport and moment for the new still. Run `gm check approved-state`
against the build and fix any lost approved element before the PR is ready. Lead the card with the approved still on
the left and the new still on the right. Follow with the current motion clip.

For a staged PR-look card, set `approved_screen`, `approved_candidate_head` and `approved_comparison`. Put the
comparison images and their neighboring JSON receipts from `gm check approved-state` in the card directory. Use the
same still and receipt in `gm review post --screen <id>` and include the quotes and answers in its question.

## Record approval

Save Kevin's approval source, the full build head, still and clip, and the explicitly approved elements in the game's
decision inventory. With per-item approval, record only those items. A label, Executor recommendation or provisional
default is insufficient approval evidence. For an approved change to a locked element, cite Kevin's new direction and
append the superseding approval with its own head and evidence. Keep the earlier record so the original can be recovered.

## Keep answered decisions

Before raising a creator Command, read the game's inventory (`games/<slug>/docs/decisions.json`, else
`docs/<slug>/decisions.json`) and the ticket's relay comments. `gm decisions raise` and `gm decide --decision <id>`
refuse an answered ID or the exact same question, including answers in the app or relayed as an `## Answered decision`.
Use `--revisit` only when Kevin ticks Re-review. `gm decide` warns when its topic already holds an answer. A proof or
rerun round keeps his selections fixed and shows the new options beside them. State that in the question.

## Closing a proof-of-works ticket

Mark the issue and the PR's `## Local tests` with `Real-path proof required: <flow to record>` when acceptance means
that a specific flow works for Kevin. Use `Refs` so a merge keeps the ticket open. Run the exact flow on the signed-in
tailnet preview or a real phone and inspect the recording. Put `Real-path proof: <HTTPS recording link>` in the
closing comment, with the build, device and observed result. A local test, a screenshot or a Works vote alone leaves
the real-path check outstanding. For a game review, run `gm review close-check <game> <ticket> <sha>
--closing-comment <file>` on the comment before closing. Record hardware-only steps under `## Local tests` as
`Post-deploy check:` with the operator or hardware and keep the software PR moving.
