# Which server answers the app

What each creator feature of the public app asks for, and which server answers (#3723).

- **Today:** the app comes from Netlify. `/api` and `/auth` pass through it to the API on the host.
- **App on Cloudflare (#3644):** the app Worker takes Netlify's place. The same API on the host answers, so nothing
  changes for a feature.
- **API on Railway (#3308):** the production role serves only what a player needs. The rest answers 404 there and
  stays on the private preview.

Sockets (voice, rooms) and file bytes pass neither Netlify nor the Worker. They go straight to the host's own address,
or to the games Worker for a published game's files ([asset CDN](asset-cdn.md)).

"Creators" are the game's owner, the people who may edit it, and admins. Players get 403 on these requests and people
who are signed out 401, unless the table says otherwise. `:id` is a game.

## Chat

| Feature | Requests | API context | Today | App on Cloudflare | API on Railway |
| --- | --- | --- | --- | --- | --- |
| Chat about a game: in the editor, while playing, on a finished task | `GET`, `POST /api/v1/games/:id/conversation/messages`, `POST …/conversation/uploads` | `game-conversation` | host | host | 404 |
| Chat of a running task | `GET /api/v1/jobs`, `/jobs/:job` and its chat stream, `POST /jobs/:job/chat`, `/chat/attachments`, `/cancel`, `/pause`, `/resume` | `jobs`, `build-chat`, `job-commands` | host | host | 404 |
| Conversation of a ticket | `/api/v1/games/:id/tickets/:n/{conversation,detail,workflow,timeline,model,stills}`, `/api/v1/core/tickets/:n/{conversation,state}` | `worker-progress`, `ticket-workflow`, `commands` | host | host | 404 |
| Chat with the executor | `/api/v1/me/executor/thread`, `…/messages`, `…/uploads` | `executor-thread` | host | host | 404 |

In the chat about a game only the owner gets answers. Admins and editors see "Only the game's owner can chat with its
agent." The request stays open until the agent has answered, up to a minute.

## Voice

| Feature | Requests | API context | Today | App on Cloudflare | API on Railway |
| --- | --- | --- | --- | --- | --- |
| Speak a message, live call | `POST /api/v1/voice/dictation-token`, `/voice/token`, `/voice/client-error` | `voice` | host | host | 404 |
| The sound itself | socket to the address the token names (`/ws/voice`) | voice host | host | host | host, but nobody gets a token |

## New Game

| Feature | Requests | API context | Today | App on Cloudflare | API on Railway |
| --- | --- | --- | --- | --- | --- |
| Talk the idea through | `/api/v1/game-drafts`, `/game-drafts/:draft/…` | `game-drafts` | host | host | 404 |
| Pick styles, sounds and a logo | `/api/catalog/…`, `/api/v1/new-game/logos` | `catalog`, `new-game-logos` | host | host | 404 |
| Limits | `/api/v1/budget/…`, `/api/v1/energy…` | `budget`, `energy` | host | host | 404 |
| Create the game | `POST /api/v1/games`, `/games/:id/provision`, `/games/:id/resume` | `games`, `game-creation` | host | host | 404 |

## Tasks

| Feature | Requests | API context | Today | App on Cloudflare | API on Railway |
| --- | --- | --- | --- | --- | --- |
| The list and its number | `GET /api/v1/me/tasks`, `/me/commands`, `/me/core-commands`, `/me/review-games` | `tasks`, `commands` | host | host | 404 |
| A game's running work | `GET /api/v1/games/:id/{commands,workers,build-order,tickets/completed}`, `/build-activity/build-order` | `commands`, `worker-progress`, `build-order`, `build-activity` | host | host | 404 |
| Look at a result and answer | `/api/v1/games/:id/{review-rounds,previews,reviews,review-drafts}/…`, `/review-play-check`, `POST …/commands/:c/answer` | `review-rounds`, `previews`, `reviews`, `commands` | host | host | 404 |

## Editor

| Feature | Requests | API context | Today | App on Cloudflare | API on Railway |
| --- | --- | --- | --- | --- | --- |
| Open, change and save | `/api/v1/games/:id/branches/:b/{design,lease,transactions,editor/…}` | `design`, `design-reset` | host | host | 404 |
| Scenes and scenery | `/api/v1/games/:id/{editor,scenery,scenes}/…`, `/scene-access` | `scenery`, `scenes` | host | host | 404 |
| Assets | `/api/v1/games/:id/assets/…`, `/editor/library` | `asset-allowlist`, `asset-scope`, `editor-library` | host | host | 404 |
| Versions and forks | `/api/v1/games/:id/branches…`, `/forks`, `/fork`, `/offers` | `branches`, `forks` | host | host | 404 |
| Publish, restore | `POST /api/v1/games/:id/publish`, `/rollback` | `releases` (production serves only its `GET` routes) | host | host | 404 |

Players also ask for `GET …/branches`, `…/branches/:b/design` and `…/builds/:build/design`, and get an answer today.

## How this was checked

On 2026-12-22, with the real app, API and app Worker on one machine and test data:

- A script listed the 212 requests in the app's source and matched each to the API's routes and to the role that serves
  them (`services/api/src/app/roles.ts`).
- **App on Cloudflare:** 211 requests were sent as an owner, an admin, a player and a signed-out visitor, straight to
  the API and through the Worker. The status was the same every time. Chat, voice, New Game and an editor save were
  used through the Worker. The speech service and the agents were stand-ins.
- **API on Railway:** the app's screens were opened as an owner, an admin and a player against the API in its `prod`
  role. No game opens there yet; the open points are on #3723.

[The walk](web-deploy.md#walk-the-app-after-the-switch) repeats the screens on the public address after a switch.
