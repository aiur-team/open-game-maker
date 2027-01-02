# Lane D: collaboration between two makers

Read January 2, 2027 (UTC), version c15fb8d97. The preview and the studio run it. The public app stayed on the version before, because its server update stopped at 02:31 UTC. Makers' requests from the public app are answered by the same studio.

**Seen** = I saw it myself. **Code** = read, not run. **Says** = a document or ticket claims it.

## The question: which single missing step stops two makers today?

**The studio may not create repositories.** The only games that belong to real makers other than the creator have repositories of their own. A copy of such a game needs its own repository, and the studio has no right to make one. The missing step is the creator's: a GitHub organization for the games, with the App installed on all its repositories (Administration and Workflows).

The exception: a game in the shared repository can be copied, and a copy can offer design values, without any new right. I found nothing in the code that blocks this. But no copy or offer exists, so nobody has shown it. All such games except test games belong to the creator, and a test maker can't reach another test maker's game. So QA can't prove it today without the creator.

## What each path uses

| Path | Today |
| --- | --- |
| New game | Folder in the shared repository (own-repository switch is off) |
| Copy of a shared-repository game | Another folder there, no history. Needs no GitHub account |
| Copy of a game with its own repository | Own private repository of the instance. History if the check of old commits is clean, else one commit naming its origin. **Refused today** |
| Version | Branch `branch/<id>` for own repositories. For shared ones, a record in the studio |
| Offer, switch off | A range of design changes in the studio's database. Nothing in git |
| Offer, switch on | One commit at `refs/ogm/offer/<id>` in the original. Both need their own repository |
| Custom tracking still needed | Which game a copy came from, offer state, and the origin note for copies without history |

## Switches

| Switch | State (seen: names in the running services) | Turn on when |
| --- | --- | --- |
| `OGM_OFFERS_AS_COMMITS` | Off | The full run in the app is accepted |
| `OGM_NEW_GAME_OWN_REPOSITORY` | Off | The organization exists and the starter is pinned |
| `OGM_REPOSITORY_CREATE_TOKEN` | Not set | Never, if the organization comes |
| App client id and secret (Connect GitHub) | Not set | With #4916 |

## Flows

| Flow | Asked | Design, approval | Code / PR | Live and switch | Tried: steps, expected, seen | Gap | Ticket | Next step |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Copy a shared-repository game | Dec 29, Jan 1 | Forks boards; says equal to them (#4955) | #4702, #5171 | In, no switch | Library > settings > Forks as test maker at 390x844, writes blocked. Expected the button, **seen**. Not pressed | claimed but never tried | #4912 | Round 1 of the script |
| Copy a game with its own repository | Dec 29 | Same | #4714, #5000 | In, but refused | API **seen**: one such game says "can be copied". Code: the copy is refused | exists but not connected | #4916, #5161 | Organization; say so before the press |
| Offer design values, take, release | Dec 29 | Forks and merge boards | #4985 and before | In, no switch | Local halves only | claimed but never tried | #4912 | Round 1 |
| Offer scenes, assets and code | Dec 30 | Same; pictures for the creator still owed | #4985, #5002 | In, switched off | Local halves only | switched off | #4912 | Round 2 |
| Original's changes into a copy | Dec 30, Jan 1 | No drawing found | None | No | Not tried | no drawing | #4996 | After round 2; same merge screen |
| Know that an offer came, or was decided | Dec 30 | No drawing found for sent offers | None; "Offered" is lost on reload (code) | No | Not tried | no drawing | #5221 | Build |
| Editor works in an own copy | Dec 29 | Access page stays | None (steps 6, 7) | No | Not tried | exists but not connected | #4912 | After round 2 |
| Two test makers, without the creator | Jan 1 | Not needed | Blocked by the test-game rule | In | The app's own rule on the studio's database, read-only: **seen** "game not found" for the other's test game | exists but not connected | #5222 | Small fix first |
| Link GitHub later | Dec 30, Jan 1 | Screen exists | `services/api/src/github` | In, keys missing | Database **seen**: nobody linked | exists but not connected | #4916 | Creator's keys |
| Transfer an existing copy | Jan 1 | No drawing | None | No | Not tried | no drawing | #5223 | Trial on a throwaway repository |
| Agents publish as the instance | Jan 1 | Not needed | Every commit is the App's bot | In | Not tried after a transfer | none | #4916 | Check in round 3 |
| Access lost or repository deleted | Jan 1, open | No drawing | No mirror | No | Not tried | no drawing | #4916 | The creator's decision |
| Each game in its own repository | Dec 23 | Not needed | `gm games split` | 3 moved, 4 active ones not (**seen**) | Not tried | exists but not connected | #4047 | After the organization |
| New instance makes its shared repository | Dec 26 | Not needed | Code: `gm instance init` exists, the `setup` and `connect` the ticket asks for don't | No | Not tried | exists but not connected | #4709, #4699 | After #4047 |
| Equal rights for every administrator | Dec 30 | Not needed | Commands and tasks still check one owner (code) | No | Not tried | exists but not connected | #4915 | After #4912, as it says |
| Display names from settings | Dec 30 | Not needed | File still in the code | No | Not tried | exists but not connected | #4904 | Unrelated to copying |

## The local run

No harness joins the app and git. Two halves exist; I ran each once on code identical to c15fb8d97 for copies and offers:

- Git half (real local repositories, GitHub replaced): 69 of 69 passed. Copy, offer, conflict, take, second offer, both kinds of history.
- App half (local database, git service replaced): 154 of 154 passed. Who may copy and offer, what is left out, take, decline, merge, undo, release.

A first start in another checkout failed before any test, because its packages weren't built. That says nothing about the code.

