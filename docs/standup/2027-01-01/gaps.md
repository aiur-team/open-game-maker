# Gaps: what was asked for, and what people can use today

Checked on January 1, 2027, about 20:30 UTC. "Live" means: in the app version players have now (`df5e5daf4522`). "On main" means: finished code that waits for the next app update.

## In one minute

Playing works, and many maker tools are live. The weak spot is the last step: most big promises are built, but nobody has used them from start to finish. Making a game with the plus button, talking by voice, and reviewing inside the app all exist, and there is no record of the owner completing any of them. Sharing changes between makers and bringing your own AI agent are built but switched off. So the next milestone should be one complete journey on a real phone, not more parts.

## Where it stands

| Area | State today |
| --- | --- |
| Playing, saving, rooms, invitations | Live. Online play was last played fully on December 31; [the newest automatic match gave no clear result](#how-this-was-checked) |
| Create a game by talking | Live up to the plan. Today's test game stopped before its first playable version: [#3256](https://github.com/aiur-team/open-game-maker/issues/3256) |
| Editor chat that acts at once | Live for values, colors and the thing you tapped: [#4526](https://github.com/aiur-team/open-game-maker/pull/4526), [#4575](https://github.com/aiur-team/open-game-maker/pull/4575), [#5153](https://github.com/aiur-team/open-game-maker/pull/5153). Pointing is on main: [#5162](https://github.com/aiur-team/open-game-maker/pull/5162) |
| Voice, one-way and two-way | Passes the automatic check on the test address in both browser engines. Owner's phone: unconfirmed, [#3258](https://github.com/aiur-team/open-game-maker/issues/3258) |
| Reviews in the app | Built, but the owner still reviews on a separate page |
| Versions, publish, roll back | Live: [#4849](https://github.com/aiur-team/open-game-maker/pull/4849) |
| Copies of games | Live, but copying at least two games was refused. Fix on main: [#5171](https://github.com/aiur-team/open-game-maker/pull/5171) |
| Offers, meaning "please take my change" | Built, switched off: [#4912](https://github.com/aiur-team/open-game-maker/issues/4912) |
| GitHub sign-in | Not started: [#4916](https://github.com/aiur-team/open-game-maker/issues/4916) |
| Outside AI agents | Start page live. Signing in and keys are switched off: [#4690](https://github.com/aiur-team/open-game-maker/issues/4690) |
| Other people installing OGM | Written guide live: [setup](https://makeopen.games/setup/). No proof on a clean machine found |
| Budgets and costs | Limits and a cost page are live. Real use per person is not charged yet |
| Controllers and on-screen controls | Live, with a check before each release. It does not prove every single button: [#4896](https://github.com/aiur-team/open-game-maker/issues/4896) |
| Steam Deck and offline download | Built. No record found of a try on a real device |
| Small retro handheld | No working path, see below |
| Notifications | Built in November: [#34](https://github.com/aiur-team/open-game-maker/issues/34). No proof on a phone found |
| Content ratings | Not started, as the owner decided: [#3975](https://github.com/aiur-team/open-game-maker/issues/3975) |

**Covered in other documents, one line each.** Catalog and New Game screens: live and close to their designs. Settings: approved today, in review, not live ([#5123](https://github.com/aiur-team/open-game-maker/issues/5123)). Editor kit: 12 of 14 parts built, no released game uses one. Resources and roles: see that document. Aiur: five read-only parts merged, switched off. Khala: see that document.

### General progress, last seven days

**What became usable:**

- Makers can edit from the public address again: [#4750](https://github.com/aiur-team/open-game-maker/pull/4750).
- The chat changes a game's settings at once, with Undo.
- Players can invite and join with a short code: [#4214](https://github.com/aiur-team/open-game-maker/pull/4214).
- A game goes on when the sign-in ends: [#4859](https://github.com/aiur-team/open-game-maker/pull/4859).
- New Game keeps your choices when you close the app: [#5132](https://github.com/aiur-team/open-game-maker/pull/5132).
- Catalog search finds the named thing first: [#5139](https://github.com/aiur-team/open-game-maker/pull/5139).

**Where the effort went.** 589 pull requests, meaning finished code changes, were merged in this repository since December 25. Sorted by title only, about 30 percent are fixes and polish. About 26 percent are tests, checks, drawings and tooling. The rest are features or parts of features, but many of those are small. A fair reading is that a quarter to a third moved a feature forward.

The owner said the same on January 1: too many small fixes nobody asked for, and too much repeated testing. He was right, and the coordinator should have seen it first.

Of 313 open tickets, 75 are automatic alarms from checks. They hide real requests.

## What is missing

Ranked by value for a family that makes and plays games.

| # | Gap, and when it was asked | State | What people feel | Size | Ticket |
| --- | --- | --- | --- | --- | --- |
| 1 | From the plus button to a playable game (November 3, again December 17) | Live but unproven | The main promise can stop after the plan | Medium | [#3256](https://github.com/aiur-team/open-game-maker/issues/3256) |
| 2 | Do a whole review inside the app (November 17) | Live but unproven | The owner needs a second place, and other makers don't have that place | Small to prove | **No ticket** |
| 3 | Voice on a real phone (December 17) | Live but unproven | "Talk to make a game" can't be promised | Small to try | [#3258](https://github.com/aiur-team/open-game-maker/issues/3258) |
| 4 | Ask in the editor's chat, approve, and it goes live (gap found December 30) | Designed in part, not built | An approved change stops before players | Medium | [#4981](https://github.com/aiur-team/open-game-maker/issues/4981) |
| 5 | Chat suggests pieces and puts them in the room (December 27) | Being redrawn | The editor shown in the trailer is not complete | Medium | [#5151](https://github.com/aiur-team/open-game-maker/issues/5151) |
| 6 | Offer a change to someone else's game (December 30) | Built, off | Makers can't work together safely | Small to finish | [#4912](https://github.com/aiur-team/open-game-maker/issues/4912) |
| 7 | Fast first opening. A slowed test phone needed 17 seconds for the app and 15 for Blobs in today's single run; the app needed about 31 two days earlier | Live, too slow | A new player may leave | Medium | [#4977](https://github.com/aiur-team/open-game-maker/issues/4977) |
| 8 | One lobby for all online games (December 22) | Approved style, not built for all | Each online game feels different | Medium | [#3937](https://github.com/aiur-team/open-game-maker/issues/3937) |
| 9 | One multiplayer module (November 5, module December 24) | Interface designed, move not done | Each new online game costs extra work | Large | [#4142](https://github.com/aiur-team/open-game-maker/issues/4142) |
| 10 | Bring your own AI agent (December 29) | Built, off; full proof missing | Developers can only build locally | Medium | [#4699](https://github.com/aiur-team/open-game-maker/issues/4699), [#4787](https://github.com/aiur-team/open-game-maker/issues/4787) |
| 11 | Each game in its own repository (December 23), and new games too (December 26) | Partly moved; for new games built, off | One game's checks can delay another | Large | #4047 |
| 12 | Sign in with GitHub (December 30) | Not started | Access can't follow a real GitHub account | Medium | [#4916](https://github.com/aiur-team/open-game-maker/issues/4916) |
| 13 | The home studio can take over if hosting fails (December 23) | Built privately; full public practice never done | An outage could last longer than promised | Medium | #3308 |
| 14 | Setup that creates its own shared repository (December 26) | Not started | A new installer needs a lot of hand work | Large | [#4709](https://github.com/aiur-team/open-game-maker/issues/4709) |
| 15 | Real use charged per person (November 26); all provider costs (December 21) | Partly live | Budgets are estimates; some providers can't be read | Medium | [#1414](https://github.com/aiur-team/open-game-maker/issues/1414), [#3721](https://github.com/aiur-team/open-game-maker/issues/3721) |
| 16 | Choose per request: just build it, or show me steps (December 7) | Designed, waits for Aiur | Small and big asks get the same process | Medium | [#2159](https://github.com/aiur-team/open-game-maker/issues/2159) |
| 17 | Play on the owner's small retro handheld (December 11) | Dropped by a later choice | It does not play there | Large | **No open ticket** |
| 18 | Trailer as the home page's first screen (December 31) | Trailer still in review | Visitors see the old page | Small | [#5076](https://github.com/aiur-team/open-game-maker/issues/5076) |

### Requests that were lost

"Lost" means no open ticket was found today.

1. **Finish one real review in the app, then retire the separate page.** [The parity ticket](https://github.com/aiur-team/open-game-maker/issues/1124) and [the parent ticket](https://github.com/aiur-team/open-game-maker/issues/1426) were closed without a record of the owner doing it.
2. **Blobs on the small handheld.** The owner's first goal was to play it there. On December 14 he chose the full web app for handhelds. Our own [device research](https://github.com/aiur-team/open-game-maker/blob/main/docs/plans/2026-12-11-handheld-export/research/devices-firmware-runtime.md) says that device has no browser. [The ticket](https://github.com/aiur-team/open-game-maker/issues/2933) was still closed as shipped. Nobody told him about the conflict, as far as the records show.
3. **Notifications on a phone.** Required in the first plan, built, and never proven as far as the records show.
4. **A drawing area in the editor,** where a sketch goes to the agent. He named it as a later idea on November 4.

An [audit on December 29](https://github.com/aiur-team/open-game-maker/blob/main/docs/research/2026-12-29-request-audit/README.md) found the cause: "merged" was treated as "done".

## Recommendation

Finish journeys in this order. A milestone is done only when a person has done it on the live app.

1. **Make.** Done when the owner goes from the plus button to a playable game on his phone, by voice, and answers one review in the app. Gaps 1 to 3.
2. **Edit.** Done when one change to Goblin Cellar is asked for in the chat, seen, approved and live for players, without leaving the app. The new settings are live too. Gaps 4 and 5.
3. **Share.** Done when a second maker copies a game, offers a change, and the owner takes it. Two people then play one online game through the shared lobby. Gaps 6, 8 and 11.
4. **Rely on it.** Done when the first opening meets an agreed limit, every game has passed the button check, and a timed takeover kept a save both ways. Gaps 7, 13 and 15.
5. **Open it up.** Done when a stranger's agent makes and publishes a game from a clean machine, and a stranger installs OGM with the guide alone. Gaps 9, 10, 12, 14 and 16.
6. **Extras.** Ratings, retro handhelds and drawing.

Two habits would help. Close a request only when the person who asked has seen it work. Put repeated check alarms into one ticket.

## Questions for the owner

1. **When can you do one 20-minute try on your phone?** It covers a new game, voice and one review. Only you can confirm these three. Recommendation: right after the next app update, once our own test has reached a playable game. Alternative: a helper tries first, which is sooner but doesn't settle your phone. It unblocks milestone 1. Without an answer, all three stay "unproven".
2. **Does the small handheld still matter?** It has no browser, so your later choice can't work on it. Recommendation: drop it for now and prove the Steam Deck instead. Alternative: a special version of Blobs for it, which is large work. Without an answer, it stays out of the plan.
3. **Is "strangers can install it" part of feature-complete?** Recommendation: yes, but as milestone 5, after your family's journeys work. Alternative: do it earlier, which delays making and sharing. Without an answer, we use this order.
4. **Who is the second maker for the sharing test?** It needs a real person with their own account. Recommendation: name one family member or friend who already has access. Alternative: two test accounts, which prove the steps but not that they are clear. Without an answer, we use test accounts.

## If asked deeper

- [Editor kit](https://github.com/aiur-team/open-game-maker/blob/main/docs/architecture/editor-kit.md): shared parts for each game's own editor.
- [Approved designs in the app](https://github.com/aiur-team/open-game-maker/issues/4051): the parent ticket for all pages.
- [Multiplayer module](https://github.com/aiur-team/open-game-maker/blob/main/docs/research/2026-12-25-multiplayer-module/README.md): what exists and the target.

### How this was checked

Ticket states, merged changes and the live version were read fresh. No page was opened by hand and no game was played for this document. Speed, voice and online results come from today's automatic check of this version on the test address; its online match gave no clear result and was accepted by the coordinator.
