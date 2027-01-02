# Which server answers the app

What the app asks for, and which server answers (#3723). As of 2026-12-28.

| Part               | Where                                                                                                | What it answers                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| App                | Cloudflare, the Worker `ogm-app` ([web deploy](web-deploy.md#cloudflare-workers))                    | the app's own files. It forwards `/api` and `/auth` to production's API                      |
| Games              | Cloudflare, the games Worker ([asset CDN](asset-cdn.md))                                             | the files of published games, and the pictures on their cards. Each needs a pass             |
| Production's API   | Railway, in the `prod` role                                                                          | only what a player needs                                                                     |
| Production's rooms | Railway                                                                                              | the sockets of rooms. The API names the address when somebody joins                          |
| Studio             | the home server: the same API in its `studio` role, with its own rooms, games host, voice and agents | everything below that makes games, on the [private preview](ingress.md#internal-app-preview) |

**The home server is also the fallback:** its API has every route of production but two, whose addresses its own code
answers. Moving players there is a step somebody takes, never automatic: the app's Worker knows one API and doesn't try
another. This repository has no command for that yet (#3308). Only a game's files fall back by themselves: when the games
Worker doesn't have a file or doesn't answer, the app asks the home server.

**One small question goes to the home server from a player's app:** when a game takes more than three seconds to load,
`local-network.ts` asks the games host of `VITE_GAMES_ORIGIN` for `/healthz`, to tell whether the browser holds back a
private address. Nothing waits for the answer. With the home server off, the game loads as before and no sentence appears,
unless this person has blocked the local network in the browser.

`services/api/src/app/roles.ts` decides which role serves a request, and `services/api/test/api-roles.test.ts` checks it.
`services/api/test/app-routes.test.ts` reads the app's code and fails on a new request that production doesn't answer. Serve
it there, or make sure that players do without it and add it to `app-routes-list.ts`. That list also names the parts of the
app that only makers use, which may ask for anything, and the few requests the test can't read.

In the tables, `:id` is a game.

## Production answers

| Feature                                            | Requests                                                                                                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in and account                                | `/auth/…`, `/api/v1/me`, `/me/name`, `/me/sign-ins`, `/me/devices`, `/devices/…`                                                                                                    |
| Games list, a game's page                          | `GET /api/v1/games`, `/games/:id`, `/games/resolve/…`, `/games/:id/controls`, `/credits`                                                                                            |
| Start a game                                       | `POST /api/v1/games/:id/play`, `/games/:id/play-token`, `GET …/builds/:build/design` for the live version                                                                           |
| The creator's scenes in the version somebody plays | `GET /api/v1/games/:id/scenes`, `/scenes/:scene`, `/scene-access`. They come with the promotion; a maker gets the home server's answer, drafts included                             |
| The published copies of a game                     | `GET /api/v1/games/:id/forks`, without copying a game or offering changes back. A maker gets the home server's answer                                                               |
| Saves, achievements                                | `/api/v1/games/:id/saves…`, `/saves/:id…`, `/games/:id/achievements…`                                                                                                               |
| Rooms, invitations, shared links and moments       | `/api/v1/games/:id/rooms`, `/rooms/…`, `/join/…`, `/invites…`, `/short-links…`, `/games/:id/snapshots…`, `/link-preview/…`                                                          |
| Notifications                                      | `/api/v1/notifications…`, `/push/…`                                                                                                                                                 |
| Bug reports, statistics, app errors                | `POST /api/v1/reports`, `/reports/:report/bundle`, `/analytics/events`, `/games/:id/play-events`, `/telemetry/client-events`. The home server collects them                         |
| Who may play or sign in                            | `/api/v1/games/:id/access`, `/admin/users…`, `/admin/invites…`, `/admin/games/:id/early-access…`. With `OGM_IDENTITY_SOURCE=prod` the home server refuses changes to these with 409 |
| Released versions, read only                       | `GET /api/v1/games/:id/releases`, `/published`, `/builds`, `/publish-preview`, `/rollback-preview`, `/publish-checks`                                                               |

## Only the home server answers

On the home server a game's owner, the people who may edit it and admins get an answer. **On the public address** it
depends on [two settings](#makers-on-the-public-address): with both, production passes the requests below on
to the home server for makers and administrators. With one of them blank, which is the default, every one of them gets a 404 `not_found`
there. A visitor or a player gets the same answer either way, and nothing of theirs reaches the home server.

| Feature                                                                 | Requests                                                                                                                                                  | API context                                                    |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **Chat** about a game: in the editor, while playing, on a finished task | `GET`, `POST /api/v1/games/:id/conversation/messages`, `POST …/conversation/uploads`                                                                      | `game-conversation`                                            |
| Chat of a running task                                                  | `/api/v1/jobs`, `/jobs/:job`, its `/chat…`, `/message`, `/cancel`, `/pause`, `/resume`                                                                    | `jobs`, `build-chat`                                           |
| Conversation of a ticket                                                | `/api/v1/games/:id/tickets/:n/{conversation,detail,workflow,timeline,model,stills}`, `/core/tickets/:n/{conversation,state}`                              | `worker-progress`, `ticket-workflow`, `commands`               |
| Work on a ticket from outside, with `gm`                                | `/api/v1/games/:id/tickets/:n/{labels,claim,progress,finish,reviews…}`                                                                                    | `agent-work`                                                   |
| Chat with the executor                                                  | `/api/v1/me/executor/thread`, `…/messages`, `…/uploads`                                                                                                   | `executor-thread`                                              |
| **Voice:** speak a message, live call                                   | `POST /api/v1/voice/dictation-token`, `/voice/token`, `/voice/client-error`; then a socket to the address the token names (`/ws/voice`)                   | `voice`, voice host                                            |
| **New Game:** talk the idea through                                     | `/api/v1/game-drafts…`                                                                                                                                    | `game-drafts`                                                  |
| Go on with an unfinished New Game on another device                     | `/api/v1/new-game/unfinished`                                                                                                                             | `unfinished-new-game`                                          |
| Pick styles, sounds and a logo; the catalogue                           | `/api/catalog/…`, `/api/v1/new-game/logos…`                                                                                                               | `catalog`, `new-game-logos`                                    |
| Limits and resources                                                    | `/api/v1/budget/…`, `/energy…`                                                                                                                            | `budget`, `energy`                                             |
| Create a game, change its title or who sees it                          | `POST /api/v1/games`, `/games/:id/provision`, `/games/:id/resume`, `PATCH /games/:id`                                                                     | `games`, `game-creation`                                       |
| **Tasks:** the list and its number                                      | `GET /api/v1/me/tasks`, `/me/open-work`, `/me/commands`, `/me/core-commands`, `/me/review-games`                                                          | `tasks`, `commands`                                            |
| A game's running work                                                   | `GET /api/v1/games/:id/{commands,workers,build-order,build-activity/…,tickets/completed}`                                                                 | `commands`, `worker-progress`, `build-order`, `build-activity` |
| Look at a result and answer                                             | `/api/v1/games/:id/{review-rounds,previews,reviews,review-drafts}…`, `/review-play-check`, `POST …/commands/:c/answer`                                    | `review-rounds`, `previews`, `reviews`, `commands`             |
| **Editor:** open, change and save                                       | `/api/v1/games/:id/branches/:b/{design,lease,transactions,editor/…}`, `/editor/saved/…`                                                                   | `design`, `design-reset`, `editor-saved`                       |
| Scenes and scenery                                                      | `/api/v1/games/:id/{editor/scenes,editor/stage,editor/fallback,scenery}…`, and `/scenes` for a maker                                                      | `scenery`, `scenes`                                            |
| Assets                                                                  | `/api/v1/games/:id/assets/…`, `/editor/library`, `/editor/originals`                                                                                      | `asset-allowlist`, `asset-scope`, `editor-library`             |
| Versions and forks                                                      | `/api/v1/games/:id/branches…`, `/forks` for a maker, `/fork`, `/offers…`, `GET /api/v1/forkable-games`                                                    | `branches`, `forks`                                            |
| Upload a finished build from outside, with `gm publish`                 | `/api/v1/games/:id/uploads…`                                                                                                                              | `uploads`                                                      |
| Publish, restore                                                        | `POST /api/v1/games/:id/publish`, `/rollback`. The studio then [brings the version to production](runbook.md#bring-a-new-version-of-a-game-to-production) | `releases`                                                     |
| **Admin:** mail, budgets, settings, builds, intake, all games, import   | `/api/v1/admin/{mail,budget,allowances,settings,gameplay,assets,builds,intake,game-imports}…`, `/admin/games` but for early access                        | `admin`, `gameplay`, `asset-originals`                         |
| GitHub connection                                                       | `/api/v1/github/…`                                                                                                                                        | `github`                                                       |

**Previews exist only on the private address.** There, anybody who may play a game sees its previews under "Versions" in the
games list. On the public address a player doesn't: a preview's files and its data are on the home server alone, and
nothing of a player's goes there. The tile isn't shown, without an error (#5307).

In the chat about a game only the owner gets answers. Admins and editors see "Only the game's owner can chat with its
agent."

## Makers on the public address

`services/api/src/app/studio-pass.ts` passes a request on when production has no answer of its own for it (`roles.ts`) and
the person is signed in there with a session and may make games. There is no second list: a new route of the studio is passed
on by itself, unless its address is under `neverPassedOn` in `roles.ts`.

- **Who asks** goes along as one signed header, good for one request, once, for a minute. Its key,
  `OGM_STUDIO_STATEMENT_KEY`, serves nothing else, and the header holds only for the home server at `OGM_STUDIO_API_URL`.
  No cookie and no token of production goes along.
- **The home server decides again** with its own copy of the accounts, which it pulls every five minutes. When the
  last pull that worked is more than 15 minutes ago, whether or not it changed anything, it answers 503 as below. It takes
  the header only with both settings and `OGM_IDENTITY_SOURCE=prod`. An administrator counts as one only if both sides say
  so.
- **A game that production doesn't have,** one without a version for players, is asked for there too: all of
  `/api/v1/games/:id/…`. A game that production has never waits for the home server.
- **A version that production doesn't have,** one that isn't released, plays in the editor too. Production passes the
  request for its play token on, the home server decides, and the games Worker gets the files from there
  ([asset CDN](asset-cdn.md#a-version-that-was-never-uploaded)). This needs a games Worker that was deployed after
  `OGM_STUDIO_API_URL` was set.
- **When the home server doesn't answer** within five seconds, the answer is 503 `studio_unavailable`, and the app says
  "Editing isn’t available right now." A change is sent only after a sign of life.
  When its answer is lost on the way, or takes more than five minutes, that is 504 `studio_answer_lost`: the change may have
  been made. Playing, saves and rooms go on. `/scene-access`, which every start of a game asks, is passed on only for a
  saved snapshot, so no released game waits. A link without `mode=play` asks for the maker's own draft first, and opens
  the released version if there is no answer. The editor's page asks again by itself and opens once there is one.

Turn it on, once the tunnel and the identity sync run ([runbook](runbook.md)):

1. In `api.env`, set `OGM_STUDIO_API_URL` to the public address of the home server's API: `https`, no path, the listener
   that refuses `/internal`. Set `OGM_STUDIO_STATEMENT_KEY` to a new random key of 32 bytes or more. Restart the API there.
2. `ogm-railway-env sync` sends both to production; deploy the API there.

Turn it off at once: blank either one in `api.env` and restart the API there. The home server then takes no such request, and makers
on the public address read that editing isn't available. To get the 404 back, remove it on Railway too, because the sync never
clears one, and deploy.

Not on the public address, also with the settings on:

| What                                                                                                             | Why                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The running picture of a preview in a review; pictures from the home server's blob store, such as those in chats | these are files, which production never serves, and their passes (`/api/v1/artifacts/…`) hold a session of the home server                                    |
| Live voice                                                                                                       | the token arrives; the call then goes straight to the address in `OGM_VOICE_WS_URL`, so it works only if that address is public                               |
| A new game in the games list before its first version                                                            | the list is production's own. The game's address and its tasks open                                                                                           |
| Publish                                                                                                          | the request is passed on, but the page before it (`/releases`, `/publish-preview`, `/publish-checks`) is production's own, which knows only released versions |
| Admin: mail                                                                                                      | the home server's outbox holds sign-in links                                                                                                                  |
| Approving an agent                                                                                               | an agent signs in on the home server                                                                                                                          |

## How this was checked

On 2026-12-28, with the code of that day on one machine and test data:

- The API was started in both roles, and its lists of routes were compared with the tables.
- [The walk](web-deploy.md#walk-the-app-after-a-switch) opened every screen as a visitor, a player, a game's owner and an
  admin: the app from its Worker, a game from the games Worker, and the API in its `prod` role. No server error, no
  crash, and no request that the Worker answered differently from the API.

Which address each part really has is set on the host, not in this repository. The walk against the public address
checks that.
