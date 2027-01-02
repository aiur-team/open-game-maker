# QA script: two makers exchange changes (lane D)

Makers A and B are the two test maker accounts. The creator takes no part. Run on the tailnet preview only.
"Values" are design values (numbers, switches, colours). "Rest" is scenes, presets, fights, asset choices and code.

**Nothing here has been run in the app.** "Today" says whether the step can run without a GitHub right we lack.

| Needs | Why |
| --- | --- |
| T1 | Each test maker can see and copy the other's test game (ticket #5222). Today the app answers "game not found" |
| T2 | A scripted sign-in for the second test maker. The script accepts one fixed address per role, so only the first has one |
| G1 | The studio may create repositories: organization, plus App permissions Administration and Workflows on all its repositories (creator) |
| S1 | `OGM_OFFERS_AS_COMMITS=true`, on the preview's API only, for the run |
| N1 | #4996, N2: transfer ticket, N3: a maker's own disposable GitHub account |

The preview and the public app share one studio API and database. So a run there is a write to live data: agree a time, name everything `QA two makers …`, and do the cleanup the same hour.

## Round 1: values, games in the shared repository

| # | Who | Step | Expected in the app | Expected in git | Today |
| --- | --- | --- | --- | --- | --- |
| 1 | A | Use A's published test game. Give B Play access | B is listed with Play | Nothing | Needs T1 to have an effect |
| 2 | B | Library > the game > settings > Forks > Fork this game | The editor opens on "… (fork)", private, owner B. A is unchanged | A new `games/<copy>` folder on the shared repository's main, by the studio's bot. No history of the original | After T1, T2 |
| 3 | B | Change one value in Main, save | B sees it. A's game doesn't change | The change waits in the studio; a commit only at release | After 2 |
| 4 | A | Change another value, and the same one as B | A sees only A's | As 3, in A's folder | Yes, alone |
| 5 | A, B | Each opens the other's game for editing by address | Refused | Nothing | After T1 |
| 6 | B | Forks > "All my changes: Offer to …" | "Offered" | No branch, no commit | After 2 |
| 7 | A | Forks > B's copy > Review offer | A new version and the merge screen. A question for each value that both changed | Nothing | After 6 |
| 8 | A | Keep one of A's, take one of B's, merge the version into Main, release | A's players get it after the input check. B's copy is unchanged | One release commit in A's folder, by the bot | After 7 |
| 9 | B | Offer another value; A declines | Gone for A. B should be told (not built, ticket #5221) | Nothing | After 2 |
| 10 | A | Take away B's Play, then B offers again | B has no way to offer, and the original isn't named | Nothing | After 2 |

## Round 2: everything, each game in a repository of its own

Start from a game that already has its own repository and that both may copy. A copies it first; A's copy is then the "original" of this round, and A publishes it.

| # | Who | Step | Expected in the app | Expected in git | Needs |
| --- | --- | --- | --- | --- | --- |
| 11 | A | Copy, build, release | A playable private game | A new private repository of the instance. History only if the check of old commits is clean, else one commit that names its origin (`Forked-From`) | G1, T2 |
| 12 | B | Copy A's game | As 2 | A second repository. Same rule for history | G1, T1 |
| 13 | B | Change a value, a scene and one line of code (agent), build | B's build shows all three | The scene on save, the code with the agent's change: commits by the bot. The value waits for the offer or a release | 12 |
| 14 | B | Forks > open "All my changes" | The list names value, scene and code file before sending | Nothing is written | S1 |
| 15 | B | Offer | "Offered" | One commit at `refs/ogm/offer/<id>` in A's repository. Not a branch, no workflow runs, none of B's other commits | S1 |
| 16 | A | Change the same scene, then Review offer | One card for the scene. The code file is named as code | No change on main yet | S1 |
| 17 | A | Keep or take, merge, release | Release is off until a build holds the offer, then the input check | A merge commit on main with two parents, by the bot | S1 |
| 18 | B | Offer a second change | Only the new change; nothing is asked twice | The new commit goes on from the last one taken | S1 |
| 19 | A, B | Both change the same code line; B offers | Refused with the file's name | Nothing left behind | S1 |
| 20 | B | Bring A's last release into the copy | A new version of the copy with A's changes | A merge commit in B's repository | N1 |
| 21 | A | Repeat 12 to 19 with the roles swapped | Same | Same | S1 |

## Round 3: GitHub linked later

| # | Who | Step | Expected in the app | Expected in git | Needs |
| --- | --- | --- | --- | --- | --- |
| 22 | B | Settings > Connect GitHub | "Connected as …". Copies stay where they are | Nothing | App client id and secret (creator), N3 |
| 23 | B | Move this copy to my account | Waiting until accepted, then the new owner | Same commit ids and repository id, new owner. B accepts within one day | N2, G1, N3 |
| 24 | Agent of B | Fix, build, release | As before | Commits by the bot, not by B | The App on B's account |
| 25 | B | Remove the App from the repository | A plain sentence says what is missing. Players keep the last release; B's offers say why they can't be sent | No access | 23 |
| 26 | B | Delete the repository | As 25 | Restore test from the studio's last copy | Recovery decision |

## Cleanup

1. Decline every open offer. Check that `refs/ogm/offer/*` is gone for declined ones.
2. Delete both copies in the app: this hides the game and archives its repository. Record repository names and ids first. The studio never deletes a repository; that takes an owner's yes.
3. Roll A's game back to its version before the run. Take away the Play access of step 1.
4. Turn S1 off again. An offer sent while it was on can still be taken, so step 1 comes first.
5. Count copies, offers and test games before and after: same numbers, apart from hidden ones.

## What can run today

- Without any GitHub right: round 1, once T1 and T2 exist. Steps 1 to 10 touch only the shared repository, which the App reaches.
- In the app right now: only step 4. A test maker could also copy one of the creator's games, but the owner who takes the offer would then be the creator.
- On one machine without GitHub: the rules of steps 2, 6 to 8 and 11 to 19, in two separate test halves. See `D.md`.
