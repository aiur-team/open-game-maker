# Lane A: New Game, reviews, notifications, settings, first setup, Steam Deck

Read January 2, 2027, 02:25 to 03:15 UTC. Core c15fb8d97 (preview and studio). The public app was still on df5e5daf: tonight's update stopped at the Railway step at 02:31Z, so nothing below was seen on the public address.
"Saw" = I opened it, queried a database read-only, or read the code. "Doc" = a ticket, log or report says it.

## Where a real maker's run stops today
Saw, on the test game of #3256:
1. **After the finished first build: nothing merges it.** 02:26Z the worker ended; open-games PR 2395 is ready, `required` green, label ci-wait. `ogm-host-steps` (the batch merger) is off since Dec 22; its stand-in reads the hand-filled lists `merge-lane/w/ogq` and `w/ogauto`, both empty. The app's go-live path takes only `creator-edit-*` rounds. Opening the game shows the empty starter; Activity says "99%, Waiting for checks".
2. **The review card has no Play** (`playUrl` null, no preview) and shows internal names.
3. **No phone notice.** 0 registered devices in both databases; studio notices never reach production.
4. Next parts of the plan: parked only because it is a test game (doc, and code read).

Before that, for a second game on the same day: a used-up allowance stops the maker at Talk with "The builder is unavailable right now" (saw the picture; cause from the re-check note; fix in PR #5206).
Time: plan pressed 17:56, worker 21:26 to 02:26 = 5 hours (3 more were the hand-removed parking).

## Flows
| flow | asked | design, approval | code / PR | live version, switch | tried: expected / seen | kind of gap | ticket | next step |
|---|---|---|---|---|---|---|---|---|
| New Game, idea to plan | Nov 3, Dec 17 | 23 boards; 19 equal (doc) | on main | live | doc: walk Jan 1 worked to the plan. Not repeated | none | #3256, #5181 | the creator's answer on the open card |
| First build starts by itself | Dec 17 | none needed | intake, launcher | on; GitHub login of the host dead since 23:00Z, fallback in use | doc #3256; saw labels and times | claimed but never tried (real maker) | #3256 | same walk again |
| First build becomes the game | Dec 17 | none needed | `promotion*.ts`, edits only | merger switched off | play the built game / empty starter | exists but not connected | #5211 | build it first |
| Progress while it builds | Jan 1 | queued state not drawn | #5197, #5199 on main | preview | ring and "Building" shown in editor and Activity; words "Waiting for checks" wrong after green | no drawing (queued state) | #5184 closed, #5195 | the creator's choice, rv-two-small-1 |
| Dictation and two-way voice | Dec 17 | approved | on main | preview | doc: both pass in Chromium and WebKit on c15fb8d97 | claimed but never tried (iPhone, public address) | #3258 | one call on the public address |
| Real review in the app | Nov 17, Jan 1 | approved review card | #4914 on main | preview | open as ordinary maker: card seen in Activity and in the game's reviews. Answer not sent: it would have steered a running worker. 433 rounds, 0 verdicts in the data | claimed but never tried | REOPEN #1124 | after the card can play |
| Card: play, choices, draft note | Nov 20 | same card | `RoundReviews.tsx`, `reviews/routes.ts` | preview | play, plain words / no Play, internal names, 403 on drafts for the owner | exists but not connected | #5213 | small, with the above |
| Phone notifications | Nov 1 plan, Jan 1 | settings switch: none | server and service worker built | live, no entry but the limit sheet | not tried on a phone; no device could be registered usefully | exists but not connected | REOPEN #34 | server half now, switch after drawing |
| Requests view | Dec 21, Jan 1 | glass boards for three scopes; not carried to the canvas | `/all/activity`, game's reviews | preview | Activity works for a maker; `/me/tasks` and Commands answer 403 to makers, the page copes | no drawing (three scopes) | #2957, #4915; admin requests: lane C | carry the boards over |
| Fresh logo after a rename | Jan 1 approved | none | New Game redraws without asking; no rename in the app found | preview | read only | no drawing | #5212 | small drawing |
| Settings, six tabs | Jan 1 approved | approved | #5189 on main, #5202 open | preview only | maker sees 4 tabs, admin 6, at phone size; the old budgets address redirects. The admin test session was too old, so People and Budget showed "Sign in again" | merged but not live | #5123, #5202 | release, then steps 2 and 3 |
| First setup of an installation | Jan 1, open | none, none proposed | `SETUP.md`, 8 steps, 17 hand points | n/a | read only | none (recommendation) | COMMENT #4709 | the creator's yes to "agents start stopped" |
| Drawing area | first spec "Decided"; later moved after version 1 | none | none | none | searched code, docs, tickets; the November 4 chat words were not found, only the summary in gaps.md | no drawing | #5210 (later) | wait |
| Steam Deck | Dec 14, Jan 1 | boards ExportDeck, matches (doc) | #2780, #2814, #3179 | live | not tried; research says no Deck was available | claimed but never tried | #5214 | after the first playable game |
| Small handheld | Jan 1: set aside | none | closed unmerged | none | no browser on the device (doc) | none (deferred) | COMMENT #2933 | none |

## Settings: what remains of old pages
The frame is new; the content inside is mostly old (saw at phone size, and in the code):
- **Agents:** the old list, "Agents cannot sign in here yet", and for admins the old defaults with the words "Options are what aiur config lists". #5202 replaces this.
- **Budget, everyone:** three old pages one after another (`Budgets`, `ResourceShares`, `EnergyAdmin`). **Yours:** still "Build quality", which nothing reads (doc).
- **People:** the old users page.
- **Tools:** links to six old pages: import, build history, game invites, asset intake, mail, UI library. Game invites belong with the game by the creator's answer of Jan 1.
- No notification switch in any tab (#34).

## Steam Deck
Done by #2933 and its parts: small screens, controller use, Chrome installer, controller layout, guide page.
Tools: 1280x800 browser with an emulated pad; any Linux machine with Steam in Big Picture; Valve's SteamOS Devkit Client and Service work with an ordinary Deck or another Linux machine. Valve advises against a virtual machine except for testing screens. Not reproducible: Gaming Mode, trackpads, back grips, keyboard, speed, sleep. The 10-minute checklist is in the ticket.
Sources: [Valve FAQ](https://partner.steamgames.com/doc/steamdeck/faq), [Valve testing](https://partner.steamgames.com/doc/steamdeck/testing) (read through search results; the page itself didn't load), [Game Developer](https://www.gamedeveloper.com/production/how-to-make-games-for-steam-deck-without-a-dev-kit).
