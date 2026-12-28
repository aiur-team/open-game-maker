# Multiplayer transports: WebSocket, WebTransport and WebRTC data channels (#4142, first research)

## Summary in plain words

- **A WebSocket is fine most of the time and stumbles when packets get lost.** At 80 ms round trip, a typical message
  takes about 41 ms one way on either kind of channel. With 1 to 5 % loss the slowest 1 in 100 WebSocket messages takes
  139 to 222 ms, because it waits for the lost one to be sent again. A "newest wins" data channel stays at about 51 ms
  for what it delivers, and even counting lost messages its slowest 1 in 100 is at most 97 ms behind.
- **A small smoothing buffer covers part of that, not all.** Blobs-style rooms show others 100 ms late today. At 2 %
  loss that covers 95 of 100 messages; the slowest 1 in 100 still arrives late enough to show as a hitch (inference).
- **WebTransport cannot run on our hosting today.** iPhones have it from iOS 26.4, but neither Railway nor Cloudflare's
  ordinary proxy offers what it needs.
- **WebRTC data channels have been on iPhones since iOS 11** and need none of that from our hosting when two
  devices talk directly. Some networks block direct links; a paid relay (TURN) covers them, at about $0.05 per GB with
  1,000 GB a month free at Cloudflare.
- **A sleeping phone and a change from wifi to mobile are not solved by any of the three.** Plan to reconnect and to
  send the current state again.

**Recommendation:** build the "reliable" and "newest wins" channels over the WebSocket relay we have, together with a
good comeback after sleep and network change. Then turn on the data channel path the app already has code for. Leave
WebTransport as a later third path.

## 1. What we have

| Fact | Where |
| --- | --- |
| Rooms are a Colyseus 0.18.10 relay on `ws`, on Railway in US West; the grant sends players to the rooms service's own Railway address | `services/rooms`, `ops/bin/ogm-railway-setup`, `docs/ops/runbook.md` (Rooms, #3309) |
| The server pings every client every 3 s | `services/rooms/README.md` |
| A seat that drops has 60 s in a match and 30 s in a lobby to come back | `services/rooms/README.md` |
| A channel seam (`input`, `state`, `event`), a WebRTC transport and a selector exist | `apps/web/src/net/transport/`, #498 |
| The app does not turn that path on: it passes no `transport` option, so no pair is attempted. The room already routes `net.signal` | `features/room/useRoomRuntime.ts`, `net/index.ts`, `services/rooms/src/routing.ts` |

## 2. Sources

Dates are the page's or snapshot's own date. "Read" means the page is undated and was read on 2026-12-25. **[excerpt]**
marks wording taken from a search result because the page itself was blocked here: check it before relying on it.
BCD is MDN's [browser-compat-data](https://github.com/mdn/browser-compat-data) 8.1.14 (2026-12-17).

### 2.1 iPhone Safari

| Feature | From iOS | Source says | Source, date |
| --- | --- | --- | --- |
| WebSocket | 4.2 | `version_added "4.2"` | BCD, 2026-12-17 |
| Data channel, incl. `ordered`, `maxRetransmits` | 11 | `"11"` for each | BCD, 2026-12-17 |
| `restartIce()` | 14.5 | version field | BCD, 2026-12-17 |
| HTTP/3 | 14, rolled out later | "Added support for HTTP/3." / "Since Sept 2024, HTTP3 is enabled for all users of Safari 16 and newer." | [Safari 14 notes](https://developer.apple.com/documentation/safari-release-notes/safari-14-release-notes), 2020-09-16; [caniuse](https://github.com/Fyrd/caniuse/blob/main/features-json/http3.json), read |
| WebSocket over HTTP/2 and /3 | 26.0 | "Added Safari support for WebSocket over HTTP/2 and HTTP/3." | [Safari 26 notes](https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes), 2025-09-15 |
| WebTransport | 26.4 | "Added support for WebTransport." | [Safari 26.4 notes](https://developer.apple.com/documentation/safari-release-notes/safari-26_4-release-notes), 2026-03-24 |
| WebSocketStream | none | `version_added: false` | BCD, 2026-12-17 |

- WebTransport datagrams are listed from 26.4, through `datagrams.createWritable()`, not `datagrams.writable` (BCD). A
  [third-party report](https://github.com/djosh34/t3-optimizations/issues/2) (read) says `datagrams` was missing on
  26.6; the WebKit bug it cites could not be opened.
- WebKit's [network code](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/NetworkProcess/webtransport/cocoa/NetworkTransportSessionCocoa.mm)
  (read) can fall back to HTTP/2, which is reliable only, unless the page sets `requireUnreliable` (our reading of it).
- Data channels offer mDNS names in place of local addresses: "Improved the privacy of local WebRTC data connections
  with mDNS ICE candidates." ([Safari 13 notes](https://developer.apple.com/documentation/safari-release-notes/safari-13-release-notes), 2019-09-19).
- "Traffic originating from WKWebView, SFSafariViewController, and Safari doesn't require local network access."
  ([TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy), 2026-10-06).
  It does not mention home-screen web apps.

### 2.2 Sleeping phone, wifi to mobile

| Source says | Source, date |
| --- | --- |
| "while the app is suspended the system may choose to reclaim resources out from underneath a network socket" (about apps, not Safari) | [TN2277](https://developer.apple.com/library/archive/technotes/tn2277/_index.html), 2011, archived |
| A WebSocket is failed when its page enters the back/forward cache; other suspensions only suspend it | WebKit [`WebSocket.cpp`](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/Modules/websockets/WebSocket.cpp), read |
| `visibilitychange` and `pagehide` work; `freeze` does not | BCD, 2026-12-17 |
| "network conditions change. One of the users might transition from a cellular to a Wi-Fi network" (the answer is an ICE restart through signalling) | [MDN, WebRTC session lifetime](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Session_lifetime), read |
| Over HTTP/3, a connection ID "can persist between different networks"; over HTTP/2 "network transitions can be problematic" | [MDN, WebTransport API](https://developer.mozilla.org/en-US/docs/Web/API/WebTransport_API), read |

**Inference:** a locked phone should be treated as gone, whatever the transport. A WebSocket is one TCP connection tied
to one address, so a network change means a new connection. **Not found in any source:** how long any connection
survives a lock, what WebRTC does during one, and whether Apple moves a WebTransport session to a new network.

### 2.3 Hosting

| Source says | Source, date |
| --- | --- |
| Railway takes no inbound UDP (staff reply) **[excerpt]** | [Railway forum](https://station.railway.com/questions/can-i-setup-turn-server-on-railway-db46bf40), read |
| Railway's public networking lists "HTTP/1.1 and HTTP/2"; WebSockets "can stay open indefinitely" **[excerpt]** | [specs and limits](https://docs.railway.com/networking/public-networking/specs-and-limits), read |
| Draining time on deploy defaults to "0 seconds" **[excerpt]** | [deployments](https://docs.railway.com/deployments/reference), read |
| Cloudflare: "HTTP/3 connection to the origin is not yet supported" | [cloudflare-docs, http3](https://github.com/cloudflare/cloudflare-docs/blob/HEAD/src/content/docs/speed/optimization/protocol/http3.mdx), snapshot 2026-12-24 |
| Cloudflare: "we may restart servers, which terminates WebSockets connections" | [cloudflare-docs, websockets](https://github.com/cloudflare/cloudflare-docs/blob/HEAD/src/content/docs/network/websockets.mdx), snapshot 2026-12-24 |
| Cloudflare has inbound UDP to a Worker through Spectrum, in public beta | [changelog](https://github.com/cloudflare/cloudflare-docs/blob/HEAD/src/content/changelog/workers/2026-12-16-inbound-udp.mdx), 2026-12-16 |
| Colyseus has a WebTransport transport: "**Experimental**… hasn't been battle tested" | [colyseus docs](https://github.com/colyseus/docs/blob/HEAD/pages/server/transport/webtransport.mdx), snapshot 2026-12-07 |

**Inference:** Railway cannot serve WebTransport or a server-side data channel, and cannot host a TURN server. No
official Cloudflare support for WebTransport was found; the UDP beta is not a route we should build on. The app being
on Cloudflare does not matter for rooms, because players connect to Railway. A deploy of the rooms service cuts every
socket and loses room state, which is in memory.

### 2.4 TURN cost

| Option | Price | Source, date |
| --- | --- | --- |
| Cloudflare Realtime | "$0.05 per GB of egress. The first 1,000 GB each month is free" (shared with their SFU) | [cloudflare-docs](https://github.com/cloudflare/cloudflare-docs/blob/HEAD/src/content/docs/realtime/sfu/platform/pricing.mdx), snapshot 2026-12-24 |
| Twilio | $0.40 per GB in US and Europe **[excerpt]** | [pricing](https://www.twilio.com/en-us/voice/pricing/us), read |
| Metered | 500 MB free; $99 for 150 GB **[excerpt]** | [pricing](https://www.metered.ca/stun-turn), read |
| coturn on a small VM | about €5.99 a month with 20 TB in Europe **[excerpt]** | [Hetzner](https://www.hetzner.com/cloud/cost-optimized/), read |

**Estimate (inference):** at the ticket's ceiling of 32 KB/s per player, a fully relayed player costs about 115 MB an
hour, so 1,000 GB is about 8,700 relayed player hours. Only players who cannot connect directly are relayed; how many
that is for our players is unknown.

## 3. Measurement: how much does waiting behind a lost packet matter?

[`measure.py`](measure.py) sends the same 200-byte message, at the same moment, over a WebSocket and over a Chromium
data channel (`ordered: false`, `maxRetransmits: 0`). `tc netem` was not available in the container's kernel, so the
script delays and drops each IP packet itself (netfilter queue). **This is not a model of TCP:** the TCP is the Linux
kernel's and the data channel is Chromium's WebRTC stack. The link is a stand-in: 40 ms one way, uniform ±10 ms per
packet, order kept, independent loss in both directions, one seed, 120 s per row, one run.

Milliseconds as median / 95th / 99th percentile. "Current after" is the time from sending a message until the receiver
has it **or a newer one**, so a lost message counts.

| loss | msg/s | channel | delay of delivered | current after | never arrived |
|---|---|---|---|---|---|
| 0 % | 20 | WebSocket | 41 / 50 / 51 | 41 / 50 / 51 | 0.0 % |
| 0 % | 20 | data channel, newest wins | 41 / 50 / 51 | 41 / 50 / 51 | 0.0 % |
| 0 % | 60 | WebSocket | 41 / 50 / 51 | 41 / 50 / 51 | 0.0 % |
| 0 % | 60 | data channel, newest wins | 41 / 50 / 50 | 41 / 50 / 50 | 0.0 % |
| 1 % | 20 | WebSocket | 42 / 51 / 139 | 42 / 51 / 139 | 0.0 % |
| 1 % | 20 | data channel, newest wins | 41 / 50 / 51 | 41 / 50 / 51 | 0.79 % |
| 1 % | 60 | WebSocket | 42 / 76 / 139 | 42 / 76 / 139 | 0.0 % |
| 1 % | 60 | data channel, newest wins | 41 / 50 / 50 | 41 / 50 / 51 | 0.94 % |
| 2 % | 20 | WebSocket | 42 / 89 / 178 | 42 / 89 / 178 | 0.0 % |
| 2 % | 20 | data channel, newest wins | 41 / 50 / 51 | 41 / 50 / 94 | 2.0 % |
| 2 % | 60 | WebSocket | 43 / 116 / 154 | 43 / 116 / 154 | 0.0 % |
| 2 % | 60 | data channel, newest wins | 41 / 50 / 50 | 41 / 50 / 57 | 1.67 % |
| 5 % | 20 | WebSocket | 44 / 160 / 222 | 44 / 160 / 222 | 0.0 % |
| 5 % | 20 | data channel, newest wins | 41 / 50 / 51 | 42 / 82 / 97 | 5.08 % |
| 5 % | 60 | WebSocket | 46 / 138 / 182 | 46 / 138 / 182 | 0.0 % |
| 5 % | 60 | data channel, newest wins | 41 / 50 / 51 | 41 / 51 / 65 | 4.89 % |

Chromium 159. What it shows:

- Without loss the two are the same.
- With loss the median hardly moves. The cost is in the tail: at 2 % the WebSocket's 99th percentile is 154 to 178 ms,
  about 105 to 130 ms over the no-loss figure; at 5 % it reaches 222 ms.
- "Newest wins" drops what is lost. Its gap is covered by the next message, so sending more often helps it: at 60 a
  second its 99th percentile "current after" is 51 to 65 ms, at 20 a second 51 to 97 ms.
- With a 100 ms smoothing buffer (today's `interpolationDelayMs`), WebSocket messages up to about 100 ms later than
  usual are hidden. The 95th percentiles fit; the 99th at 2 and 5 % do not (inference; no game was run).

**Not covered:** one link only, while a relayed message crosses two (each can lose it); bursts of loss, which mobile
networks have; a full send queue on a slow link; large snapshots split over several packets; Apple's TCP and WebKit.

Run it (Linux, root): see the top of the script, then `unshare -n python3 measure.py`.

## 4. Recommendation

### Build first

1. **The module's two channels over the WebSocket relay:** `reliable, in order` and `newest wins`. It reaches every
   player, today's hosting carries it, and games get the final interface at once. On a WebSocket "newest wins" can only
   drop a message that has not been handed to the socket yet (keep the latest per key while the socket is backed up).
   That helps a slow link, not a lost packet.
2. **Coming back:** notice `visibilitychange`, `online` and silence; reconnect to the same seat; send a full snapshot.
   Every transport needs this, and it is what players will meet most (inference).
3. **Sequence numbers and send times on `newest wins`,** and a smoothing buffer that follows the measured lateness.

Then **the data channel path**: wire the existing transport to `net.signal`, add TURN credentials minted by the API,
and keep the relay as the fallback. Decide with numbers from real matches how often a pair would have been better.
With "one leads", the far end is the leader's device; a server leader needs a host with inbound UDP.

### Leave open in the interface

- A game names the channel's promise (`reliable` or `newest wins`), never the transport.
- `newest wins` may lose, reorder and drop messages on any path, including the relay. Each message has a key and a
  sequence number, and the module discards old ones.
- A size limit per `newest wins` message of about 1,100 bytes, so it fits one datagram later (inference). Today's
  snapshots of 1.5 to 2.9 KB ([#498 research](../transport-498-2026-11-05.md)) are over it: split or shrink them.
- The path to one player can change during a match, in both directions, without the game noticing.
- The far end may be a relay, another player's device or a server.
- "Interrupted" and "back, here is the state" are events every game handles.
- Round trip, loss and lateness are readable per player.

WebTransport fits behind the same two channels. Look again when a rooms host offers HTTP/3, Colyseus' transport is no
longer experimental and enough players are on iOS 26.4 or later.

### What only a real iPhone can answer

Each in Safari and as a home-screen app, on a real Railway room and with a data channel:

1. Lock for 5, 30, 120 seconds: is the connection still alive, does it say it closed, how long until the game plays?
2. Switch wifi to mobile and back mid-match: time until the close is noticed; does an ICE restart work?
3. How often two phones connect directly on mobile networks and home wifi, and when TURN is needed.
4. Loss and lateness on real mobile data, and the same WebSocket tail with Apple's TCP.
5. Do data channel messages keep their rate in Low Power Mode and with the screen dimmed?
6. Whether `datagrams` works on the current iOS (before any WebTransport work).

## 5. Open points

- The Railway statements are search excerpts: `docs.railway.com` was blocked here. webkit.org and the WebKit bug
  tracker were blocked too.
- Nothing was measured on the live site, on Railway or on an iPhone. Nothing was bought or set up.
