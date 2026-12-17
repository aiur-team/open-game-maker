# Live multiplayer hosting: where the rooms service should run (#3309, phase 1)

**Recommendation:** run `services/rooms` unchanged as one always-on Fly.io Machine in `lax` (shared-cpu-1x, 512 MB),
about **$3.75 a month**. It carries only room traffic. The API keeps issuing the join token, and nothing in the rooms path
needs the NUC to be public. Railway is the runner-up: its deploys are simpler, but it costs more and is farther away.
Phase 2 starts once Kevin picks a host. No account, key or spend was used for this research.

Evidence: `main` at `a9ff93a69`, measured 2026-12-17 from the NUC's home connection. The measurement scripts are in
[`measure/`](measure/).

## 1. What the rooms service is today

| Fact | Where | What it means for hosting |
| --- | --- | --- |
| One Node process: Colyseus `0.18` on `ws` with a Hono `/internal/*` app beside it. It binds `127.0.0.1`, and Funnel publishes it at `:8443/ws/rooms` | `services/rooms/src/server.ts`, `main.ts`, `ops/bin/ogm-ingress.sh` | It runs anywhere Node 24 runs. A host must bind `0.0.0.0` (a one-line config change) |
| It is a relay only: no simulation, no game files, no database. Room state lives in memory | `services/rooms/README.md` ("What the room never gains") | No volume and no asset traffic. A restart ends live rooms, as it does on the NUC today |
| Joining needs no API call. The client gets a grant from the API, an HMAC token with a 600 s TTL signed with `OGM_WS_TOKEN_SECRET`, and the room verifies it offline | `services/api/src/rooms/grant.ts`, `@ogm/room-protocol` `verifyGrant`, `LIMITS.grantTtlSec` | This is already the "short-lived token from the API" the ticket asks for. The host only needs the shared secret |
| API → rooms: create, revoke, options, invalidate-user and device revoke over `OGM_ROOMS_INTERNAL_URL`, with a bearer secret | `services/api/src/rooms/client.ts`, `services/rooms/src/internal.ts` | The NUC calls out to a public HTTPS URL. Nothing calls in |
| Rooms → API: `POST /internal/rooms/:id/ended` to `OGM_API_INTERNAL_URL`, retried 3 times, then dropped | `services/rooms/src/lifecycle.ts` | This is the only call that goes *into* the API. A hosted relay cannot reach a tailnet-only API (§4) |
| The client learns where to connect from the grant's `roomsUrl`, which is `publicOrigin + /ws/rooms` | `grant.ts` `roomsUrl()` | Phase 2 adds one API setting for the hosted URL. The web app has no `connect-src` rule to change |
| Caps: 128 KB WebSocket payload, `net.state` 8 KB at 10/s, `net.inputs` 512 B at 45/s, at most 8 seats | `server.ts`, `packages/contracts/src/room.ts` | Bandwidth has a hard ceiling per seat (§2) |
| It uses about 120 MB of memory with no rooms open | `ps` on the NUC | 256 MB would be tight, so plan on 512 MB |

**How Blobs uses it** (open-games `games/blobs`, `gm.manifest.json` `net`): `authority: per-seat`, `seatStateHz: 10`,
`inputDelayTicks: 3`, `maxSeats: 4`. Each seat simulates its own board at 60 Hz and publishes it as `net.state` 10
times a second. The SDK sends `net.inputs` every 2 ticks (30/s, with the last 3 frames repeated) and a `net.checksum`
every 30 ticks (2/s). Attacks travel as `net.event`. The room routes all of it to the other seats and never reads it.
The SDK's netcode layer is the one platform layer every game uses, so a better relay host helps every multiplayer game,
not only Blobs.

## 2. Measurements

### Round trip to the rooms service

[`measure/ws-rtt.mjs`](measure/ws-rtt.mjs) uses the app's own Colyseus SDK. It creates a real protocol-2 Blobs room as
the QA maker, joins it with an API grant, and times the room's `ping` → `pong`, 200 samples sent one at a time, 100 ms apart. The
*Funnel* runs dial the public Funnel ingress, which is the path an outside player's browser takes. The *tailnet* runs
dial the node directly.

| Path | Runs | p50 (ms) | p90 (ms) | p99 (ms) |
| --- | --- | --- | --- | --- |
| Tailnet, direct (the server's own cost) | 3 | 1.5–1.7 | 5–12 | 22–30 |
| Funnel, the path players use today | 5 | **33.8–39.8** | 40–53 | 55–105 |

The service itself takes under 2 ms, so almost all of the 34–40 ms is the trip through Funnel. Even a player who lives
next to the NUC goes out to Tailscale's ingress and back (§3). A player farther away pays their distance to the ingress,
plus the ingress-to-home leg, plus the home upload.

[`measure/tcp-rtt.mjs`](measure/tcp-rtt.mjs) times TCP connects (about one network round trip) from the same connection.
These stand in for the candidate hosts:

| Host | p50 (ms) | What it stands for |
| --- | --- | --- |
| Funnel ingress (both public addresses) | 19.3, 20.2 | One leg of today's path |
| Cloudflare anycast (`colo=LAX`) | 7.5 | A Durable Object placed near the player |
| Fly.io anycast edge (`fly-region: lax`) | 15.5 | An app in `lax` (the edge and the region are the same city) |
| AWS `us-west-1` (Northern California) | 23.6 | Railway US West. Railway publishes only "California" for it, and its bucket code is `sjc` |
| AWS `us-west-2` / `us-east-1` | 43.3 / 75.2 | A region in Oregon, or one in the east |

Estimated round trip to a hosted relay = network round trip + about 1.5 ms of server time: **Fly `lax` ≈ 17 ms, Railway
US West ≈ 25 ms, a Cloudflare DO ≈ 9 ms, against 36 ms (34–40) today**. Phase 2 replaces these estimates with
`ws-rtt.mjs` runs against the real host.

### Bandwidth per player

[`measure/blobs-state-size.ts`](measure/blobs-state-size.ts) runs two Blobs seats for 90 s with seeded random inputs. It
restarts a round whenever a board tops out, so every slice differs. Each 10 Hz slice is wrapped the way the SDK
publishes it.

| Message | Size (bytes) | Rate per seat | Bytes/s |
| --- | --- | --- | --- |
| `net.state` (one seat's board, base64 JSON) | p50 1135, p90 1261, max 1437 | 10/s | ≈ 11,400 |
| `net.inputs` (3 frames; estimated from the codec, not captured) | ≈ 155 | 30/s | ≈ 4,650 |
| `net.checksum`, `net.tick`, `ping` | ≈ 70 each | ≈ 4/s | ≈ 250 |

**Blobs 1 v 1: about 16 KB/s up and 16 KB/s down per player, ≈ 1 MB each way per player per minute.** In a 4-seat
match, each player still uploads ≈ 16 KB/s but downloads ≈ 48 KB/s. The relay sends ≈ 32 KB/s for a 1 v 1 and ≈ 190 KB/s
for four seats. A state message is about twice the 540 B that Blobs' own budget assumes (open-games
`games/blobs/docs/research/57-online-play.md` §3.12). That budget assumes a compact base64 grid, but Blobs publishes
its boards as JSON (about 970 B by the same document), and the SDK's base64 wrapping adds another third.

**Compression.** The same stream run through deflate with a shared window (WebSocket `permessage-deflate` with context
takeover, which every browser offers) shrinks to **5.3%** of its size. Deflating each message on its own only reaches
54%. Inputs are not measured but are repetitive, so assume about 25%. Together, a Blobs player would send and receive
about an eighth of today's bytes. The game and the SDK need no change: Phase 2 turns on `perMessageDeflate` in
`WebSocketTransport` and measures the CPU cost.

**Monthly egress at family scale** (an assumption: 20 hours of 1 v 1 and 10 hours of 4-seat play a month, no
compression): 20 × 115 MB + 10 × 690 MB ≈ **9 GB a month**, or about 1 GB with compression. That costs about $0.18 on Fly
($0.02/GB in North America) and $0.45 on Railway ($0.05/GB). Bandwidth is a rounding error. Latency and fixed fees
decide the choice.

### Not measured

- **A live two-browser Blobs match on the preview.** `gm qa multiplayer` with the Blobs journey failed at "fixed
  accounts, same room, ready and start" in 3 runs, with fresh QA sign-ins and with and without the Funnel route (about
  100 s timeout, console errors). Bandwidth above therefore comes from real message sizes multiplied by the SDK's fixed
  send rates, not from a capture. The measuring journey (WebSocket frame counters added to `install`) is ready for when
  the QA journey works again.
- **Latency from the family's devices.** Everything above was measured from the NUC's connection. A player in another
  metro adds their distance to the relay in every option. Fly's choice of regions matters most there (§3).

## 3. Hosts compared

| | **Fly.io** (recommended) | Railway | Cloudflare Durable Objects |
| --- | --- | --- | --- |
| Round trip near home | ≈ 17 ms (`lax`) | ≈ 25 ms (US West, California) | ≈ 9 ms |
| Runs `services/rooms` as it is | Yes, as a Docker image | Yes, as a Docker image or Nixpacks | **No.** Colyseus and `ws` do not run in Workers. The 1,382-line `GameRoom`, its schema sync, and the web client's `@colyseus/sdk` would all need rewriting |
| Regions | 17 (`lax`, `sjc`, `dfw`, `ord`, `iad`, `ewr`, …); moving is one command | 4 (California, Virginia, Amsterdam, Singapore) | Placed near the first client to reach the object |
| Cost at our scale | shared-cpu-1x 512 MB **$3.69/mo** + egress ≈ $0.05–0.20; no plan fee | Hobby **$5/mo** fixed, which includes $5 of usage (about 0.12 GB RAM ≈ $1.20 + CPU, so it stays at $5) | Workers Paid **$5/mo** minimum; an active match keeps the object awake (no hibernation), but that fits the included 400,000 GB-s |
| Deploy from main | `fly deploy` from a GitHub Action with a deploy token | Connect the repo; it deploys on push and can wait for CI | `wrangler deploy` from a GitHub Action |
| Secrets, logs | `fly secrets set`, `fly logs` | Dashboard or CLI variables, log view | `wrangler secret`, `wrangler tail` |
| WebSockets | Native; long-lived connections through the proxy | Native; WebSockets are exempt from the HTTP 5/15-minute limits | Native, with hibernation |
| Cold starts | None with `auto_stop_machines = "off"`, `min_machines_running = 1` | None (serverless sleeping off) | Object start in milliseconds |
| Deploy restarts | End live rooms, as a NUC restart does; deploy when no room is open | The same | The same |

**Why Fly over Railway.** Both run today's code unchanged, and both have no cold start once the machine is pinned on.
Fly is closer (≈ 17 against ≈ 25 ms) and cheaper ($3.75 against $5). If the family plays from another metro, Fly can move
to a region near them with one command, which Railway's four regions cannot match. Railway's advantage is real but small:
it deploys on push with no CI token. One Fly deploy token in GitHub secrets covers the same need, and Phase 2 adds that
single step.

**Why not Cloudflare.** It is the lowest latency, but only by about 8 ms more, and it costs a rewrite of the relay and of
the app's room client. That puts the netcode layer every game shares at risk for a gain players will not feel in a
puzzler. Reconsider it only if a twitch game needs a relay inside every metro.

**#3308 (prod backend off the NUC)** needs a $5–10 host for the API, the database and the games host. Fly fits that too:
a Machine with a volume for SQLite, in the same region, at about 2–3 ms from rooms. Choosing Fly for both leaves one
provider, one token and one log tool. This ticket does not depend on #3308: rooms works hosted while the API stays on
the NUC.

## 4. The smallest design (phase 2)

```
browser ──HTTPS──▶ API (NUC today, #3308 later) ── issues grant {sub, roomId, role, exp ≤ 600 s}, HMAC
browser ──WSS────▶ rooms on Fly lax ── verifies the grant offline, relays state, events, inputs (deflate on)
API ─────HTTPS───▶ rooms /internal/* (Bearer OGM_ROOMS_INTERNAL_SECRET) ── create, revoke, options
API ── on grant issue and every 60 s: GET /internal/rooms/:id/options; 404 → ended ('relay_gone')
```

1. **Image.** `services/rooms/Dockerfile`: `pnpm deploy --filter @ogm/rooms --prod`, Node 24 slim, `node dist/main.js`.
   Add `OGM_ROOMS_HOST` (default `127.0.0.1`, set to `0.0.0.0` on Fly) to `config.ts` and pass it to `listen()` in
   `main.ts`, which binds `127.0.0.1` today. Ship no game files, art or audio.
2. **Fly app.** A `fly.toml` with one Machine in `lax`, 512 MB, `auto_stop_machines = "off"`, `/healthz` as the check,
   `OGM_ROOMS_PORT` set to the port the Fly service routes to, and secrets `OGM_WS_TOKEN_SECRET`, `OGM_ROOMS_INTERNAL_SECRET`, `OGM_GAMES_ORIGIN`, `OGM_API_INTERNAL_URL`.
3. **Deploy from main.** A workflow job runs after the required checks pass on `main` and calls
   `flyctl deploy --remote-only` with `FLY_API_TOKEN`. It skips the deploy when `services/rooms` and the packages it
   depends on are unchanged, so live rooms are rarely cut.
4. **API.** Add `OGM_ROOMS_PUBLIC_URL`, which overrides `roomsUrl()`. Point `OGM_ROOMS_INTERNAL_URL` at the Fly URL. The
   grant and its secret do not change.
5. **The one inbound call.** Make the rooms → API `ended` callback optional, so it is skipped when no API URL is
   reachable. Extend the existing `relay_gone` reconciliation (`services/api/src/rooms/rooms.ts`) in two places. First,
   check the room's options before issuing a grant, and return `410 room_ended` on a 404, so a player is never handed a
   grant for a room the relay has lost. Second, run a sweep of open rooms on a timer as background cleanup. Nothing then
   needs to call into the NUC, so it can become tailnet-only (#3308).
6. **Compression.** Turn on `perMessageDeflate` with context takeover in `WebSocketTransport` and confirm the ≈ 1/8
   figure with the measuring journey.
7. **Turn off Funnel for `/ws/rooms`.** Remove the `/ws/rooms` line from `ops/bin/ogm-ingress.sh`. The NUC preview's
   rooms can stay on the tailnet for staging.
8. **Done when** a Blobs two-account match runs through the Fly relay from the preview and from prod, and `ws-rtt.mjs`
   measures a p50 at or below the 34–40 ms recorded above.

**Threat notes.** `/internal/*` becomes reachable from the internet. It stays behind a bearer secret of at least 32
bytes, compared in constant time, and Phase 2 can add a Fly-side allowlist of the API's egress address. The grant secret
now lives in two places (the API and Fly secrets), and each side holds exactly one secret today. Rotating one side
before the other would refuse every join until both match. Phase 2 lets the relay accept a second, next secret: add the
new secret to the relay, switch the API to sign with it, wait one grant TTL (600 s), then remove the old one. The relay
stores no user data and logs no payloads.

## Sources

- Railway: [plans and pricing](https://docs.railway.com/reference/pricing/plans),
  [regions](https://docs.railway.com/reference/regions),
  [public networking limits](https://docs.railway.com/networking/public-networking/specs-and-limits),
  [where us-west2 is](https://station.railway.com/questions/where-is-us-west2-25c92bd7)
- Fly.io: [pricing](https://docs.fly.io/about/pricing), [regions](https://docs.fly.io/reference/regions/)
- Cloudflare: [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
