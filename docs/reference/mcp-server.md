# MCP server

For agents and chat clients that cannot install `gm`: a server for the Model Context Protocol (MCP) in the app's own API,
at `<the app>/api/v1/mcp`. It only reads. To build a game, use [`gm`](cli.md).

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

Each tool is one `GET` of the app's API, made with the caller's own key. So it gives exactly what that request gives the
person, and the app's log names the agent and the request.

| Tool                  | Request                                                 |
| --------------------- | ------------------------------------------------------- |
| `whoami`              | `/api/v1/me/agent`                                      |
| `list_games`          | `/api/v1/games`                                         |
| `get_game`            | `/api/v1/games/:game`                                   |
| `get_live_version`    | `/api/v1/games/:game/published`                         |
| `list_versions`       | `/api/v1/games/:game/releases`                          |
| `list_builds`         | `/api/v1/games/:game/builds`                            |
| `get_game_settings`   | `/api/v1/games/:game/branches/main/design`              |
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

## For developers

The code is in `services/api/src/mcp`; a tool is one entry in `tools.ts`. Its route must be open to agents in
`services/api/src/app/agent-table.ts`. The server speaks the protocol versions 2025-11-25 and 2025-06-18, keeps no sessions,
opens no streams, and takes one message of at most 64 KiB in each request. It refuses pages of other sites by their
`Origin`, as the rest of the app does.
