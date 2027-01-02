---
name: gm-design-review
description: Use whenever work reaches the creator for review or a creator decision is due, on any creator-request ticket (phase:*, lane:creative, role:* game work), from the editor chat or New Game. When to add a review round, how a round works (gm review post, the card, play link and scenario, media per option), when to block (almost never), one question per screen, the decision inventory, needs-changes with and without Re-review, and how approval moves the ticket on. The creator-facing contract over aiur Commands.
---

# Creator review

Review is the product (Kevin, 2026-11-20: "agents should think of the questions and decisions so the user doesn't
have to"). You find the decisions, show each one with the thing itself, build your recommendation meanwhile, and the
system carries his verdict back to you. A Command (aiur's decision record) is the transport; this skill is
what OGM puts in it.

## When a round is due

- **Every step of `gm-design-loop` ends in one round:** the mock, the prototype and each implement or polish round.
- **Every playable build that changes what the creator can do or see** is a prototype review (below), the first
  walk-around demo included. A PR with no creator-visible change writes `Prototype review: none`.
- **Every `open` inventory decision on the ticket** is raised on its first turn (`## Creator decisions`), and a
  decision you discover while building goes into the inventory first, then is raised the same way:
  `../gm-core/references/decision-inventory.md`.
- **Never for engineering.** Engines, libraries, file layout, tooling, budgets, CI, retries and host steps are yours,
  or the Executor's (`Executor:` in the workpad). Only what a player would notice goes to the creator, and every such
  choice does: never settle one silently. Before asking anything, read the game's [decision inventory](../gm-core/references/decision-inventory.md) on
  `origin/main` (and `git grep` its tests) for an answer already given; never ask the same question twice. This holds
  for rounds from non-game tickets too: a music-library ticket re-asked Goblin Cellar's cellar music after Kevin had
  picked Cluster B and Silencia (2026-12-06: "again i already code our goblin cellar songs... we have a big duplicate
  work problem"). Show a tool's result on an unanswered slot, or attach it to the answered one as a note.
- **Never for something the creator supplied.** His own image or layout is built exactly; post only a confirmation
  (Approve / Needs changes), never options (Kevin, 2026-11-22). A ticket that quotes his direction ("revert") is
  decided: build it, never re-ask.

## Never block

- **Raise every pick non-blocking**, then keep working: build the recommendation, ship it as provisional, and swap to
  the creator's pick in a later round. Silence is a provisional default, recorded as `defaulted`, never as approval;
  a later answer still wins.
- **Block only** for spend, accounts, licences or an irreversible step. A review is never one of them. Questions that
  can only be words (rules, scope, audience) go to the voice queue with `gm ask`, never a blocking Command.
- **End the turn in human-review** after posting a round; the verdict wakes the ticket. Never re-polish and re-ask
  before the verdict.

## What a round shows

- **A board port** shows board | build | diff heat map per state and its difference list ([design-port.md](../gm-core/references/design-port.md)).
- **The thing itself on every option:** a still, clip, audio file or playable slice, never words alone. Motion is a
  short seamless MP4 or GIF that plays muted; sound is a playable audio file; a screen option is a rendered mock of the
  real screen in the game's look, never a bare layout sketch. Phone first; each item readable (at least 150 px); the
  pack original or approved target beside a recreation, with its metadata (kind, model, cost, skill).
- **A trailer's first card is the finished cut, with sound**; audio questions wait until he has seen it
  (preference `trailer-audio-after-cut`, `gm-trailer` step 8).
- **About ten options** (at least eight) for a look or an inventory decision, except a mockup round: at most three
  (preference `mockup-options-max-3`; `--phase mock`), each a visible step toward the concept,
  never a near-copy of the current screen. For a look he dislikes, about ten options rendered in the real game.
  Default to multi-pick (like or dislike each); a single pick only when options truly exclude each other.
- **Item reviews: numbered collections.** A review of many items (an item library, a creature set) shows one image per
  pack and type with every item numbered (`gm-assets`, `gm assets sheet --collections`), one option per collection;
  he approves collections and names exceptions by number.
- **One question per screen.** A round that covers several screens gives each its own option set; never one option
  that bundles screens.
- **A title that stands alone:** the game, the slot and what the pick replaces, e.g. "Goblin Cellar · dungeon fight music ·
  replaces the placeholder loop". Slots: title, in-level, fight, pause, editor, or the screen or asset by name. Never a
  bare question ("Which sound like a dungeon?" left Kevin guessing, 2026-12-02); `gm review post` titles and
  `gm decide` topics follow the same rule.
- **A one-line caption per option** saying what it decides, and a recommendation with its reason. One decision per
  Command, or one multi-question Command when the creator judges each option separately.
- **A clip shows its moment:** an on-screen caption at the moment that matters, slowed or paused there, plus a
  before/after pair (Kevin, 2026-11-09).
- Quote and answer Kevin's latest asks, then show the [approved baseline](references/approved-rounds.md) beside the new still.
- **Plain words, linked sources:** say what a ticket is, never a bare number (at most in parentheses); link every pack,
  tool or vendor you name to its store or source page and a preview (Kevin, 2026-11-24, 2026-11-25).
- **Experiments get one card:** a bake-off posts one final side-by-side card built by `gm bakeoff table`, every arm
  with its metrics row ([gm-bake-off](../gm-bake-off/SKILL.md)).
- **WebKit is the Play gate:** run `gm qa review-play <exact-play-url> --storage-state <qa-state> --json` for 60 seconds at 390×844, 3× and touch; it fails a link that did not boot into its scenario. A missing or failing WebKit result is not a Play pass; Chromium is supplemental.
- **No gameplay question without a working Play link** straight into the slice (Kevin, 2026-12-02: "'playable once
  prototype lands' means i can't weigh in on this"). Declare the slice in the game's `scenarios` (named start state,
  fixed seed, no title or menus).

## Post a round

1. **Raise the decisions** with `gm decisions raise <id>` (validates option media and records the Command), or ask a
   new one with `gm decide` (its flags: gm-core, "Ask, don't assume").
2. **Post the round** with `gm review post <submission.json>` in the game workspace: a fresh UUID `id` (reuse it only
   for an uncertain retry), track and phase ids from `review/tracks/`, category, the ticket number as a string, the
   full commit SHA and `prNumber` when known. Media are `still` or `clip` entries with `sha256:…` refs (clips carry
   `hasAudio`) or `file:<path>` for a local PNG, JPEG or MP4; copy shared media into the workspace first.
   A still composited from generated art first runs `gm images record <composite> --from <image-record.json>`;
   game art in a still passes `gm look readability <image>` (every score at least 7) before it is posted.
3. **A playable round** runs `gm live-build` after each change. Before posting, commit, then run `gm preview` on
   that commit: the card plays that build, also after the worker has ended, and a post without it is refused (a game
   with its OGM files in `ogm/` needs none). Include a build item with `"ref": "live"`, its
   scenario, and a non-empty `notes` array of concise playtest observations. Give the submission a `question`.
   On the relay card, set `preview_url` to `https://<app-host>/live/<slug>/<ticket>?scenario=<name>`. The card can
   offer Play while the PR is open, once the workspace preview passes the Play gate.
4. **The prototype review section** goes in the round and the PR body:

   ```md
   ## Prototype review
   Play: <play link>   Clip: <phone-playable MP4>
   **Works now:** move with the stick, enter the shop, open the chest
   **Known limitations:** no attacking, no walk animation, no setting yet
   **Weigh in on:** enemies-first-biome, town-shop-building, inventory-ui-grid
   ```

   Works now and Known limitations come from the `gm-playtest` pass on this build, and its playtest notes go with the
   round. Before publication, Play opens the reviewed slice at `/live/…?scenario=<name>`. Once the round’s PR has
   merged and its change is in the current published release, the relay uses `https://<app-host>/g/<gameId>/play?scenario=<name>`.
   The published card gets one Play link, with `scenario=` and no `build=` or `preview_url` destination. Confirm the
   reviewed scenario exists in that release and run the WebKit Play gate on the exact published URL. Verify Works now
   and Known limitations in that build and list every limitation a player hits in the first minute. Weigh in on names 3–6 inventory ids, each raised as its own
   decision. `gm check` fails a Play link with no scenario, and `gm review post` a build item without one.
5. **Ship each round that beats prod:** mark the PR ready with `Refs #<ticket>` so it merges and publishes, and keep
   iterating on a new branch; after three stills rounds on one step, ship the best. The ticket stays open until the last step is approved.

## The verdict comes back

- **Approve** moves the ticket up a step automatically (`gm-design-loop`, "The system moves the steps"). An approval
  that carries a note ("looks good, but add X") is a change request first: do X as the next round on this step.
- [Record exactly what Kevin approved](references/approved-rounds.md#record-approval).
- **Thumbs down** (verdict `kill`, or "Thumbs down" beside an option in the notes): he doesn't want that version. It
  never ships and isn't reworked; needs changes means he wants it, fixed (Kevin, 2026-12-20).
- **Needs changes with Re-review ticked:** another round on the same step.
- **Needs changes without Re-review:** apply clear notes, record it with
  `gm review changed <ticket> <round-id> <sha> <pr>`, keep the PR limited to those notes and add
  `Changed per notes: <round-id>` to its body. Ambiguous notes get another round instead. A mixed card (approvals
  plus a small note) is the same: fix the note and ship, no new card (preference `mixed-card-no-rereview`).
- **An answer** arrives as a `gm-decision-answer` (use its exact `option_label`); record it with
  `gm decisions answer <id> <label> [--note <text>]` before changing the build, plus `--reuse <path>
  --generator <script>` when the approved work is something later tickets should extend.
- **An answer in chat** (game chat, ticket conversation, voice reply) that settles an inventory decision is recorded
  the same turn with `gm decisions answer <id> [<label>] --quote "<his words>" --source <link>`, verbatim, so no later
  worker asks it again (gm-core `references/decision-inventory.md`).
- Carry every earlier note forward; never close one while it is unmet.
- **A repeat ask or one set member becomes a check first** (Kevin, 2026-12-17: "ive asked for these walls to use the
  same height and thickness as cut stone like 10 times ... this is clearly a deeper problem"). When a note restates an
  earlier ask (review-page picks arrive tagged `Repeat ask:`; compare notes from chat and comments with the ticket's
  earlier notes yourself) or names one member of a family (wall sets, tiles, buttons,
  characters, enemies), write a test or `gm check` that measures every member against the approved reference before
  changing art, watch it fail on the members that are off, then fix all of them. Name the check in the PR. A test that
  pins today's wrong value is a bug to fix, not a constraint (og #1910). Preference `repeat-ask-family-check`.
- Keep [answered decisions](references/approved-rounds.md#keep-answered-decisions) until Kevin requests Re-review.
- Require a [real-path recording](references/approved-rounds.md#closing-a-proof-of-works-ticket) before closing a proof-of-works ticket.

## Who else acts

- **The Executor** decides a pick at once when his standing words or an earlier answer settle it (Kevin can
  overturn), puts every round on the review page as a card, relays his picks back, and owns answers that reach beyond
  your ticket (`../gm-new-game/references/answer-routing.md`).
- Before his verdict, a round goes back only for objective defects (missing images, an original not attached, fewer
  options than asked, scale off by a large factor, pixels unchanged since the last round). The Executor also sends it
  back when the quotes are stale or a request is unanswered. Kevin judges the look and feel.
- **You** never wait on any of that: keep building the recommendation.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm ask`, `gm check`, `gm decide`, `gm decisions answer`, `gm decisions raise`, `gm live-build`, `gm review`.
