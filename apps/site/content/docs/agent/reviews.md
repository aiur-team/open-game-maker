---
title: Reviews and decisions
summary: Every product choice goes to the creator with media; engineering choices are yours.
section: Build a game
order: 5
kicker: Guide
pair: reviews
---
## The contract

- **Taste and product go to the creator,** every time. Never settle one silently.
- **Engineering is yours:** scope, retries, tooling, shipping.
- **Never wait.** Every question carries a recommendation; build it while the creator decides. An answer that comes later still wins.

## Decision inventory

The inventory can have a game-local `games/<slug>/docs/decisions.json` and an instance-root `docs/<slug>/decisions.json`. Readers combine them, preferring the game-local entry when IDs match. The `gm decisions` commands read and write the game-local file if it exists, otherwise the root file; `gm decisions render` generates its `decisions.md`. One entry per thing judged by itself ("which three enemies", never "combat design"); nothing about engines, tooling or budgets.

{{decision-fields}}

## Commands

A Command is a question with clickable options, raised non-blocking with media on every option: stills, a short muted loop, audio or a playable build. One decision per Command, or one Command with a question per option when the creator judges each separately; let the creator pick several unless the options exclude each other. `gm decide` asks, `gm command wait` waits.

## Review cards and conversations

Reviews are shown as cards for individual ticket rounds. A ticket's Conversation supports text and two-way voice; a confirmed spoken instruction is sent to that ticket's worker. Links can open a ticket Conversation using `/all/activity?ticket=<source>%23<number>`, the Reviews list with `/all?menu=reviews`, or a card with `/all?menu=reviews&review=<card-key>`. Access still follows the viewer's permissions.

Instance owners can open the Executor conversation from the app's pinned chat bar. Tap the microphone to dictate. **Send** posts the transcription, and **Talk live** switches to two-way voice. Tap **Close voice** to exit. To comment on an app element, tap **Point at something**, select the element, and tap **Comment on this**. The next message carries the component, route, viewport, build SHA, and a screenshot crop when available.

## Prototype review

Every playable build that changes what the creator can do or see is raised as a prototype review:

```md
## Prototype review
Play: <play link>   Clip: <phone-playable MP4>
**Works now:** move with the stick, enter the shop, open the chest
**Known limitations:** no attacking, no walk animation
**Weigh in on:** enemies-first-biome, town-shop-building
```

The play link starts a named scenario the game declares (`GameModule.scenarios`), so the creator lands in the slice under review. `gm check` fails a play link with no scenario.

When a creator dismisses a review round, the worker receives a `dismissed` verdict after the undo window. Treat it as a dismissal, not an approval or a change request.

Dismissed standalone questions and quick voice sessions are hidden in the app and reported to the worker after the same undo window. The underlying Command remains open; the notification does not select an answer.

Answers to older rounds arrive as feedback on those rounds. The newest round continues to control the ticket's review workflow.
