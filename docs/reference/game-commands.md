# Game Command inbox

The Commands inbox lists the open aiur Commands of one game's tickets and answers them through the same path as the
build chat. Aiur owns Command persistence, revisions and answer validation; Open Game Maker owns the mapping from a
game to its ticket identifiers and never receives aiur supervisor credentials.

## Reading the inbox

`GET /api/v1/games/:gameId/commands` returns reviewable Commands of every job in the game that the caller may edit:

```json
{
  "commands": [
    {
      "job_id": "j_...",
      "ticket": "478",
      "title": "Build the moon gate",
      "command_id": "cp_...",
      "decision_id": "d_...",
      "version": 3,
      "question": "Which gate should the courtyard use?",
      "options": [
        { "id": "stone", "label": "Stone arch", "media": { "url": "...", "width": 640, "height": 360 } },
        { "id": "wood", "label": "Wooden door", "media": { "url": "...", "width": 640, "height": 360 } }
      ],
      "recommend": "stone",
      "blocking": true,
      "opened_at": "2026-11-04T10:00:00.000Z"
    }
  ]
}
```

Commands are newest first. A Command appears only once aiur's decision is correlated, so `decision_id` and `version`
are always present; answered, moot and uncorrelated Commands are left out. `summary` is the decision's short topic (aiur's
`short_summary`) when it has one; a builder's Command keeps its job's title instead, since `gm command request` sends
the same placeholder topic for every question. `media` is a signed blob URL, the same one the build chat renders for an
option that carries an image, GIF, video or audio.
Review Commands appear only when every option has media or a playable preview. Incomplete reviews are omitted until their
ticket supplies the missing media. The creator review feed (`GET /api/v1/me/commands?includeQuestions=1`) includes
`missing_media_commands` descriptors for those hidden reviews; the web review screen uses them to request repair from the
owning ticket. The game inbox response also includes these descriptors for the game owner. Product questions marked
text-only remain eligible for their separate question queue.
`gm decisions raise` requires at least eight media-backed options for a new inventory choice; prepare about ten.
Previously submitted decisions can still be synchronized without being asked again.

### Player-facing only

The inbox lists only Commands meant for the player. Engineering and operations questions go to the Executor and never
reach a creator view. Aiur has no audience field yet, so a decision aiur holds counts as the player's only when it
carries Game Maker's creator marker (`CREATOR_AUDIENCE_MARKER`, which `gm decide` writes) or a gm command marker;
any other decision is left out. A builder's own `command.request` question is the player's by construction.

## The menu's decision inbox

`GET /api/v1/me/commands` returns the signed-in creator's open player-facing Commands across every game they may edit,
in the same shape plus `game_id` and `game_title`. Commands that block their build come first, then the longest
waiting. The top-right menu badge counts them, lists their topics, and opens each in a decision modal that offers
the next one after an answer. Each answer goes through its game's route, as below. A game whose aiur instance does not
answer within 5 seconds, or that fails to list, is left out of that read rather than failing the others.

### Product questions

A product question is a creator Command in plain words with no media (rules, scope, audience). `gm ask` raises one with
Game Maker's creator marker and its text-only marker (`CREATOR_TEXT_ONLY_MARKER`); a look, sound or feel question is a
review-deck decision (`gm decide`) and carries the thing itself on every option. Product questions carry
`text_only: true` and, while they wait for a voice talk, are not shown one by one: both inboxes leave them out of
`commands`. When a game has at least `OGM_VOICE_QUESTIONS_AT` (default 1) waiting, `GET /api/v1/me/commands` lists it
once in `question_sessions` (`game_id`, `game_title`, `count`), and the menu shows that game as one entry offering a
quick voice chat, counted in Needs you. It is never pushed or opened on its own.

A product question stops waiting and shows as a normal card (#4919) when voice is not set up, when a voice call failed
in the last 6 hours for a reason other than the person's own microphone (reported to `POST /api/v1/voice/client-error`),
or when it has waited 4 hours (30 minutes if it blocks).

In a build job `gm ask` also writes the question to the job outbox. Where Aiur is off (or the job has no Aiur link)
the app owns it (#4919): it gets the id `app_<command id>`, is answered once by the people who may answer Commands,
and the answer, with the review's words, lands in the agent's inbox for `gm command wait`. The relay first writes a
`stored` receipt there, or `refused` with the reason when nothing could show the question; where Aiur is on, Aiur
owns it as before.

For a look or sound pick, `gm decide` and `gm command request` require at least eight options; aim for ten.
Use `--choice-kind gameplay` for gameplay-feel choices, or `--choice-kind confirmation` for two responses to the
same preview. Playable choices also carry a PNG preview (`--preview`) or a chat attachment (`--media`).

Opening the entry starts two-way voice on the `questions` target (`{ kind: "questions", game_id, creator_id }`). The
agent is briefed with the queued questions, oldest first, and the game's decision record, and asks them one at a time.
A clear spoken answer is saved to its Command at once, through the job's command when a build owns it and as the
creator's own aiur answer otherwise. An ambiguous answer, a skip or a stop leaves the question queued.

## Answering

Answer through the job's command route, not the inbox route:
`POST /api/v1/jobs/:jobId/commands/:commandId/answer` with `{ "option_id": "stone" }`. It validates the option
against the job's Command and calls aiur's canonical Decision API with the Command's `version`, so an answer
from the inbox, from the job conversation modal and from an inline Command card are the same operation. A `409`
means another writer answered first and the returned status is the winner's.

A review (`{ "review": { "likes": [], "dislikes": [...] } }`) without a like picks nothing. It needs no `option_id`, and one
sent beside it is ignored: the stored Command and the worker's inbox name no option, and aiur gets the review itself.

## Builds review inbox

The Builds badge opens the Builds popover. Its need-review button filters the list to the creator's game Commands, core Commands, and unanswered review rounds; select an item to open its review. Swipe a round right to approve or left to add a change note; the thumbs and undo buttons
provide the same controls. Swipe between Command options or use the letter buttons, then pick an option and optionally
add a typed or dictated note before sending it. After a verdict is saved, the inbox opens the ticket conversation,
where the creator can see the answer, worker progress and replies. A command verdict is retried if its delivery to
the worker is interrupted; a ticket waiting for review or checks is reworked with the verdict as its reason.
Core Commands are labeled Core and are visible to the instance owner and every administrator, who have
equal rights in Commands, the inbox and the task list. Makers, players and the QA administrator are refused. The API connects to the local core daemon
using `AIUR_API_URL` and `AIUR_API_TOKEN` from its environment. `OGM_INSTANCE_OWNER_ID` names the owner and
`OGM_CORE_BUMP_CORE_REPO` identifies the core tracker. The core source or its target list is unavailable when its required
settings are unset or the tracker cannot be read; the API cannot safely separate core and game tickets without it.
An administrator may answer any game's review cards, as its owner may.
PC core daemon Commands can also be included by setting `OGM_CORE_PC_AIUR_URL` and
`OGM_CORE_PC_AIUR_TOKEN` to the PC daemon's loopback endpoint and token, and `OGM_CORE_PC_REPO` to its `owner/repository` tracker. Core command routes accept `?daemon=pc`;
they default to the existing core daemon.
A Command card sends a pick or change note through `POST /api/v1/games/:gameId/commands/:decisionId/answer`
with the displayed version. Aiur records the creator's answer and the review ledger records its notes.
Core ticket conversations use `GET` and `POST /api/v1/core/tickets/:ticket/conversation` and accept the same optional
daemon selector as core Commands. They are limited to the instance owner, administrators and tickets belonging to that core tracker.

When a review lacks media, the inbox does not offer a verdict. It requests media from the owning ticket with an
idempotent message and shows whether that request was confirmed. A human-review ticket without a matching Command or
round appears in the Builds list; expand its row to request missing media. The API checks the ticket still belongs to the game and has no open
review before requesting media. Its endpoints are `POST /games/:gameId/commands/:decisionId/missing-media`,
`POST /games/:gameId/review-rounds/:id/missing-media`, and `POST /games/:gameId/tickets/:ticket/missing-review`
under `/api/v1`; they require the game owner and reject a request when the review is already present.
For a round whose referenced playable is unavailable, the inbox uses `?kind=build`; the API rechecks the matching
preview before asking the agent.

## Track review rounds

The Review view shows open art and sound rounds posted with `gm review post`, using their stored stills, capture clips, or mock audio. Gameplay mocks may use a still or clip; later gameplay rounds use a playable preview. A host publish also posts one prototype round for the published build when its merged PRs include creator-visible work; the card links to that exact build and shows the merged works, known limitations, decision ids and capture status. Every 10 minutes, the deployed QA review hook checks that a published build has a recorded round and raises an operator attention when it does not.
Mock audio must be uploaded as a local file through the ticket-scoped preview relay. `gm review post` uses ffmpeg to verify that it decodes before upload.
The game owner can answer Looks right or Needs work with a note; the answer is recorded against that round. Gameplay
rounds appear as playable previews and include their design question. Needs work includes an unchecked Re-review option: check it to request another round; otherwise the worker applies clear notes without another review and asks again when the notes are ambiguous.
When a round names a concept target, the Review view places it beside the work or playable preview.
For fidelity phases, a Looks right answer with a note stays on the current phase so the note can be addressed before advancing.
New rounds and creator Commands are grouped into a notification for the game owner. An unanswered round also gets one
recorded reminder after 24 hours. Waiting never records an answer.

## Preview reviews

A game's Review view also lists workspace previews sent with `gm preview`. Each preview plays in its card and offers
Looks right or Needs work with an optional note of up to 3,900 characters. The answer is delivered to the ticket that uploaded the build; the
card leaves the queue after delivery and a later upload opens a new one. Preview files and assets use a short-lived,
revocable access URL issued to a game editor and an isolated frame, and never change the live build or share its asset cache.
After a verdict, the editor can still show the latest preview for its game branch while the build remains unmerged.
The previous review URL is revoked, and retained builds remain linked to their review records. Single-choice Commands can also be
answered from the queue using their letter buttons and an optional note; opening a row still shows its media deck.

## Skipping a question

`POST /api/v1/jobs/:jobId/commands/:commandId/skip` takes the Command's recommended option without the player
choosing, and records the decision as skipped. A Command without a recommendation cannot be skipped (`409`
`command_recommendation_missing`).

## Design decisions

Every answered New Game Command — in the creation chat's `scope` ticket or on the New Game request's own ticket — is a
design decision. Each records the decision id (`D-01`, `D-02`, …), the question, the options, the recommended option,
the answer that now stands, whether the player answered or a provisional default did, whether the player skipped, what
it affects and what it superseded. An answer on an edit's feature ticket is not a design decision.

- **Provisional default.** An open design Command with a recommendation that goes unanswered for
  `OGM_DESIGN_DEFAULT_MS` (default five minutes) is answered with that recommendation. The default is provisional: it
  unblocks the tickets waiting on the Command, and the Executor is messaged on the New Game parent issue so it can
  re-plan the Build Order.
- **Late change.** A later answer to the same Command is a new decision whose `supersedes` names the earlier one. Aiur
  keeps the answer the Command was first given; the decision history carries the later choice, and the Executor is
  messaged with the decision id and affected tickets so it can re-plan with `gm-new-game`. The answer route returns
  `200` with `status: "superseded"` and the earlier decision's id in `supersedes`.
- **None of these.** A review that likes no option is a decision too: `chosen` is `null`, in both reads.
- A repeat of the same answer for the same Command records nothing and answers `200` with the answer already standing.

`GET /internal/games/:gameId/design-decisions` returns the whole history, oldest first, to the shared internal secret
(`x-ogm-internal`) or to a design agent's scoped `ngc1` request token whose game is this one — the private read the
Executor and the design agent use. A token minted for another game's request is `403`; a user session reads neither.

```json
{
  "decisions": [
    {
      "id": "D-01",
      "game_id": "g_...",
      "job_id": "j_...",
      "ticket": "42",
      "command_id": "cp_...",
      "decision_id": "d_...",
      "question": "Which door?",
      "options": [
        { "id": "wood", "label": "Wooden" },
        { "id": "iron", "label": "Iron" }
      ],
      "recommended": "iron",
      "chosen": "iron",
      "origin": "default",
      "skipped": false,
      "affects": ["42"],
      "supersedes": null,
      "at": "2026-11-04T18:06:00.000Z"
    }
  ]
}
```

`GET /api/v1/games/:gameId/design-decisions` returns the player's readable summary — the question, the chosen label and
whether the choice was theirs or a default — to a signed-in member who may play the game. The options and the aiur
decision id stay in the private history.

## Embedding

The browser renders the inbox and every job conversation through aiur's embeddable components (aiur#7487, #7488) when
they are installed, and through Open Game Maker's own markup until then. That covers the per-job modal opened from the
menu, the editor's feature scoping dock and New Game creation, whose scope session is job-backed. The adapter in
`apps/web/src/features/aiur/embed.tsx` hands each element a scope (`game`, the game's aiur `tickets`, and Open Game
Maker's proxy URLs for `commands`, `conversation` and `stream`) plus its features, and reads answers back from the
element's `aiur-answer` event. Every URL in that scope is an Open Game Maker route: the browser never calls aiur.

## Ticket discussions

The Builds panel opens the existing build chat for tickets associated with a job. For a running or completed ticket
without a job (an Executor-filed ticket), it shows shared comments, agent workpads and comments, and the daemon's
recent worker progress and assistant replies. The creator can send a message to the ticket's worker from this view;
sent messages are stored with the game and ticket. The API rechecks the issue's
current game label before reading or sending. The view refreshes periodically; delivery follows the daemon's existing
message policy.

The conversation's Reviews tab collects that ticket's open and past reviews in time order, with the newest at the
bottom. Review cards also remain in the chat.
