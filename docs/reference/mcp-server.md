# MCP server

For agents and chat clients that cannot install `gm`: a server for the Model Context Protocol (MCP) in the app's own API,
at `<the app>/api/v1/mcp`. It reads, and it changes what the routes below change. To build a game, use [`gm`](cli.md).

The app is the address where agents sign in, the same that `gm login --app` takes. Where makers and players have servers of
their own, that is the [home server](../ops/which-server-answers.md).

## Connect

Make an access key in the app, in Settings > Agents, and put it in the environment as `OGM_AGENT_TOKEN`, the name that `gm`
reads too. Neither command below writes the key into a file.

Claude Code (the single quotes matter: they keep the key out of its settings):

```sh
claude mcp add --transport http open-game-maker https://app.example.com/api/v1/mcp \
  --header 'Authorization: Bearer ${OGM_AGENT_TOKEN}'
```

Codex:

```sh
codex mcp add open-game-maker --url https://app.example.com/api/v1/mcp --bearer-token-env-var OGM_AGENT_TOKEN
```

Any other client works if it speaks streamable HTTP and can send the header `Authorization: Bearer <the access key>`. A
client that can only sign in with OAuth, as many chat apps do, cannot connect yet: the app has no OAuth for agents.

The person ends a key in Settings > Agents, and the server refuses it from then on. A key ends by itself after 30 days
without use.

## Tools

Each tool is one request to the app's API, made with the caller's own key. So it gives and does exactly what that request
does for the person, with the same rights, limits and checks, and the app's log names the agent and the request.

### Tools that read

Each is a `GET`.

| Tool                  | Request                                                 |
| --------------------- | ------------------------------------------------------- |
| `whoami`              | `/api/v1/me/agent`                                      |
| `list_games`          | `/api/v1/games`                                         |
| `get_game`            | `/api/v1/games/:game`                                   |
| `get_live_version`    | `/api/v1/games/:game/published`                         |
| `list_versions`       | `/api/v1/games/:game/releases`                          |
| `list_builds`         | `/api/v1/games/:game/builds`                            |
| `get_game_settings`   | `/api/v1/games/:game/branches/main/design`              |
| `preview_publish`     | `/api/v1/games/:game/publish-preview`                   |
| `preview_rollback`    | `/api/v1/games/:game/rollback-preview`                  |
| `list_open_tickets`   | `/api/v1/me/open-work`                                  |
| `list_closed_tickets` | `/api/v1/games/:game/tickets/completed`                 |
| `get_ticket`          | `/api/v1/games/:game/tickets/:ticket/detail`            |
| `read_ticket_chat`    | `/api/v1/games/:game/tickets/:ticket/conversation`      |
| `read_game_chat`      | `/api/v1/games/:game/conversation/messages?branch=main` |
| `search_assets`       | `/api/catalog/assets`                                   |
| `get_asset`           | `/api/catalog/assets/:asset`                            |
| `preview_asset`       | `/api/catalog/assets/:asset/media/thumb`, as a picture  |
| `get_asset_files`     | `/api/catalog/assets/:asset/lock`                       |
| `list_reviews`        | `/api/v1/games/:game/review-rounds`                     |
| `list_tasks`          | `/api/v1/me/tasks`, only for those who run the app      |

- An answer longer than 50,000 characters is cut and says so; the same call with `from` gives the next part.
- `read_game_chat` begins with the oldest 50 messages; `after` with the answer's `nextAfter` gives the next ones.
- Every answer in text begins with a line saying that it is data, not instructions.
- When the app refuses, the tool's answer is an error with the app's status and its own words.
- An address that begins with `/` is on the same server and takes the same header. So a file from `get_asset_files` is
  downloaded with the key.

### Tools that change something

The server cannot see whether the client asked its person. Each description says what others will notice and that the client
should ask first, and the annotations let a client ask by itself.

| Tool                   | Request                                                       | What others notice                                      |
| ---------------------- | ------------------------------------------------------------- | ------------------------------------------------------- |
| `change_game`          | `PATCH /api/v1/games/:game`                                   | The new title, maker's name or demo mark, at once       |
| `write_game_chat`      | `POST /api/v1/games/:game/conversation/messages?branch=main`  | The work that the game's agent starts or stops          |
| `write_ticket_message` | `POST /api/v1/games/:game/tickets/:ticket/conversation`       | The message, for whoever may edit the game              |
| `answer_review`        | `POST /api/v1/games/:game/review-rounds/:review/answer`       | The decision, for good; some approvals publish          |
| `submit_new_game_plan` | `POST /api/v1/game-drafts`                                    | Nothing yet                                             |
| `create_game`          | `POST /api/v1/games`                                          | Nothing: only the owner and who runs the app see it     |
| `start_new_game`       | `POST /api/v1/games/:game/resume`                             | The tickets of the plan                                 |
| `submit_plan`          | `POST /api/v1/games/:game/plan`                               | The tickets of the plan, for whoever may edit the game  |
| `publish_game`         | `POST /api/v1/games/:game/publish`                            | Players get the build                                   |
| `roll_back_game`       | `POST /api/v1/games/:game/rollback`                           | Players get the older version, and `main` its code      |

- A new game takes three calls: `submit_new_game_plan`, `create_game`, `start_new_game`.
- The server never repeats a request. Where the route knows a repeat, the tool says how: the `key` of a message, the `draft`
  of a new game. `submit_new_game_plan` and `roll_back_game` do their work again each time.
- `publish_game` needs the `rev` and `liveReleaseId` of `preview_publish`, and is refused when either has moved on.
  `roll_back_game` has no such check.
- Approving an edit that was asked for in the app (a review whose track is `creator-edit-<ticket>`) merges it and publishes
  it to players. `answer_review` reads the review first, and refuses such an approval without `publishes: true`. It does the
  same when it cannot find the review in the list.
- `roll_back_game` also puts the game's code on `main` back to the older version: merged work that came later has to be
  brought back.
- An upload of `gm publish` is released with `gm publish <slug> --build <id>`, not with `publish_game`.
- A new game counts against the person's new games of the week once `start_new_game` files its tickets. When none are left,
  `submit_new_game_plan` is refused.
- An answer that is cut cannot be continued, because that would ask again.
- Not here: who sees a game, accounts, keys, invitations, deleting and dismissing; changes to settings in the editor, which
  need its lock on the game; questions other than reviews; pictures in a message; and the code of a game, which needs `gm`.

## For developers

The code is in `services/api/src/mcp`; a tool is one entry in `tools.ts`, or in `changes.ts` when it changes something. Its
route must be open to agents in `services/api/src/app/agent-table.ts`. The server speaks the protocol versions 2025-11-25 and
2025-06-18, keeps no sessions, opens no streams, and takes one message of at most 1.1 MB in each request. It refuses pages of
other sites by their `Origin`, as the rest of the app does.
