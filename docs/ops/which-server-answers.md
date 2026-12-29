# Which server answers the app

What the app asks for, and which server answers (#3723). As of 2026-12-28.

| Part | Where | What it answers |
| --- | --- | --- |
| App | Cloudflare, the Worker `ogm-app` ([web deploy](web-deploy.md#cloudflare-workers)) | the app's own files. It forwards `/api` and `/auth` to production's API |
| Games | Cloudflare, the games Worker ([asset CDN](asset-cdn.md)) | the files of published games, and the pictures on their cards. Each needs a pass |
| Production's API | Railway, in the `prod` role | only what a player needs |
| Production's rooms | Railway | the sockets of rooms. The API names the address when somebody joins |
| Studio | the home server: the same API in its `studio` role, with its own rooms, games host, voice and agents | everything below that makes games, on the [private preview](ingress.md#internal-app-preview) |

**The home server is also the fallback:** its API has every route of production but two, whose addresses its own code
answers. Moving players there is a step somebody takes, never automatic: the app's Worker knows one API and doesn't try
another. This repository has no command for that yet (#3308). Only a game's files fall back by themselves: when the games
Worker doesn't have a file or doesn't answer, the app asks the home server.

`services/api/src/app/roles.ts` decides which role serves a request, and `services/api/test/api-roles.test.ts` checks it.
In the tables, `:id` is a game.

## Production answers

| Feature | Requests |
| --- | --- |
| Sign-in and account | `/auth/…`, `/api/v1/me`, `/me/name`, `/me/devices`, `/devices/…` |
| Games list, a game's page | `GET /api/v1/games`, `/games/:id`, `/games/resolve/…`, `/games/:id/controls`, `/credits` |
| Start a game | `POST /api/v1/games/:id/play`, `/games/:id/play-token`, `GET …/builds/:build/design` for the live version |
| Saves, achievements | `/api/v1/games/:id/saves…`, `/saves/:id…`, `/games/:id/achievements…` |
| Rooms, invitations, shared links and moments | `/api/v1/games/:id/rooms`, `/rooms/…`, `/join/…`, `/invites…`, `/short-links…`, `/games/:id/snapshots…`, `/link-preview/…` |
| Notifications | `/api/v1/notifications…`, `/push/…` |
| Bug reports, statistics, app errors | `POST /api/v1/reports`, `/reports/:report/bundle`, `/analytics/events`, `/games/:id/play-events`, `/telemetry/client-events`. The home server collects them |
| Who may play or sign in | `/api/v1/games/:id/access`, `/admin/users…`, `/admin/invites…`, `/admin/games/:id/early-access…`. With `OGM_IDENTITY_SOURCE=prod` the home server refuses changes to these with 409 |
| Released versions, read only | `GET /api/v1/games/:id/releases`, `/published`, `/builds`, `/publish-preview`, `/rollback-preview`, `/publish-checks` |

## Only the home server answers

**On the public address every request below gets a 404 `not_found`,** whoever asks. On the home server a game's owner,
the people who may edit it and admins get an answer.

| Feature | Requests | API context |
| --- | --- | --- |
| **Chat** about a game: in the editor, while playing, on a finished task | `GET`, `POST /api/v1/games/:id/conversation/messages`, `POST …/conversation/uploads` | `game-conversation` |
| Chat of a running task | `/api/v1/jobs`, `/jobs/:job`, its `/chat…`, `/message`, `/cancel`, `/pause`, `/resume` | `jobs`, `build-chat` |
| Conversation of a ticket | `/api/v1/games/:id/tickets/:n/{conversation,detail,workflow,timeline,model,stills}`, `/core/tickets/:n/{conversation,state}` | `worker-progress`, `ticket-workflow`, `commands` |
| Chat with the executor | `/api/v1/me/executor/thread`, `…/messages`, `…/uploads` | `executor-thread` |
| **Voice:** speak a message, live call | `POST /api/v1/voice/dictation-token`, `/voice/token`, `/voice/client-error`; then a socket to the address the token names (`/ws/voice`) | `voice`, voice host |
| **New Game:** talk the idea through | `/api/v1/game-drafts…` | `game-drafts` |
| Pick styles, sounds and a logo; the catalogue | `/api/catalog/…`, `/api/v1/new-game/logos…` | `catalog`, `new-game-logos` |
| Limits and resources | `/api/v1/budget/…`, `/energy…` | `budget`, `energy` |
| Create a game, change its title or who sees it | `POST /api/v1/games`, `/games/:id/provision`, `/games/:id/resume`, `PATCH /games/:id` | `games`, `game-creation` |
| **Tasks:** the list and its number | `GET /api/v1/me/tasks`, `/me/open-work`, `/me/commands`, `/me/core-commands`, `/me/review-games` | `tasks`, `commands` |
| A game's running work | `GET /api/v1/games/:id/{commands,workers,build-order,build-activity/…,tickets/completed}` | `commands`, `worker-progress`, `build-order`, `build-activity` |
| Look at a result and answer | `/api/v1/games/:id/{review-rounds,previews,reviews,review-drafts}…`, `/review-play-check`, `POST …/commands/:c/answer` | `review-rounds`, `previews`, `reviews`, `commands` |
| **Editor:** open, change and save | `/api/v1/games/:id/branches/:b/{design,lease,transactions,editor/…}`, `/editor/saved/…` | `design`, `design-reset`, `editor-saved` |
| Scenes and scenery | `/api/v1/games/:id/{editor/scenes,editor/stage,editor/fallback,scenery,scenes}…`, `/scene-access` | `scenery`, `scenes` |
| Assets | `/api/v1/games/:id/assets/…`, `/editor/library`, `/editor/originals` | `asset-allowlist`, `asset-scope`, `editor-library` |
| Versions and forks | `/api/v1/games/:id/branches…`, `/forks`, `/fork`, `/offers…`, `GET /api/v1/forkable-games` | `branches`, `forks` |
| Publish, restore | `POST /api/v1/games/:id/publish`, `/rollback`. The studio then [brings the version to production](runbook.md#bring-a-new-version-of-a-game-to-production) | `releases` |
| **Admin:** mail, budgets, settings, builds, intake, all games, import | `/api/v1/admin/{mail,budget,allowances,settings,gameplay,assets,builds,intake,game-imports}…`, `/admin/games` but for early access | `admin`, `gameplay`, `asset-originals` |
| GitHub connection | `/api/v1/github/…` | `github` |

In the chat about a game only the owner gets answers. Admins and editors see "Only the game's owner can chat with its
agent."

**The app doesn't hide these features on the public address yet** (open on #3723). Some screens open with nothing in
them or say "Try again" (editor, versions, catalogue, activity, mail); Budgets says "Not allowed". Use the private
preview for this work. Some of these requests also come from screens that work: a signed-in player's games list and game
ask for `/budget/status`, `/jobs`, `/games/:id/commands`, `/branches` and `/scene-access`, and do without an answer.

## How this was checked

On 2026-12-28, with the code of that day on one machine and test data:

- The API was started in both roles, and its lists of routes were compared with the tables.
- [The walk](web-deploy.md#walk-the-app-after-a-switch) opened every screen as a visitor, a player, a game's owner and an
  admin: the app from its Worker, a game from the games Worker, and the API in its `prod` role. No server error, no
  crash, and no request that the Worker answered differently from the API.

Which address each part really has is set on the host, not in this repository. The walk against the public address
checks that.
