// Time 'ping' -> 'pong' round trips through the real rooms service, as a signed-in player's browser does.
// Creates one protocol-2 room for the game as the QA maker, joins it with the app's own Colyseus SDK, pings, leaves.
//
// usage (from the repository root):
//   OGM_API=<api origin> OGM_STATE=<maker storage state> OGM_GAME=<game id> OGM_BRANCH=<branch id> OGM_BUILD=<build id> \
//     node docs/research/2026-12-17-multiplayer-hosting/measure/ws-rtt.mjs [ingress ip] [samples]
// With an ingress ip the WebSocket dials that address (TLS name unchanged): the Funnel ingress, as an outside player.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import tls from 'node:tls';

const require = createRequire(new URL('../../../../apps/web/package.json', import.meta.url));
const WS = createRequire(require.resolve('@colyseus/sdk'))('ws');
const [ip, samplesArg] = process.argv.slice(2);
const samples = Number(samplesArg ?? 200);
const api = process.env.OGM_API;
const host = new URL(api).hostname;
const cookie = JSON.parse(readFileSync(process.env.OGM_STATE, 'utf8')).cookies.map((c) => `${c.name}=${c.value}`).join('; ');

/* The SDK reads globalThis.WebSocket when it loads, so the override must exist before it is required. */
globalThis.WebSocket = class extends WS {
  constructor(url, options) {
    const extra = ip ? { createConnection: (o) => tls.connect({ ...o, host: ip, servername: host }) } : {};
    if (options && typeof options === 'object' && !Array.isArray(options)) super(url, { ...options, ...extra });
    else super(url, options, extra);
  }
};
const { Client } = require('@colyseus/sdk');

const response = await fetch(`${api}/api/v1/games/${process.env.OGM_GAME}/rooms`, {
  method: 'POST',
  headers: { cookie, 'content-type': 'application/json' },
  body: JSON.stringify({
    branchId: process.env.OGM_BRANCH,
    buildId: process.env.OGM_BUILD,
    initialPhase: 'playing',
    protocol: 2,
    maxPlayers: 2,
  }),
});
if (!response.ok) throw new Error(`room create ${response.status}`);
const created = await response.json();
const room = await new Client(created.roomsUrl).joinById(created.roomId, {
  grant: created.grant,
  buildId: created.pin.buildId,
  protocol: 2,
});

const rtts = [];
let pending;
room.onMessage('pong', (message) => {
  if (pending && message.c === pending.c) {
    rtts.push(performance.now() - pending.at);
    pending.done();
  }
});
room.onMessage('*', () => {});
for (let i = 0; i < samples; i += 1) {
  await new Promise((done) => {
    pending = { c: Date.now() + i, at: performance.now(), done };
    room.send('ping', { t: 'ping', c: pending.c });
    setTimeout(done, 2000);
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
}
rtts.sort((a, b) => a - b);
const q = (p) => rtts[Math.min(rtts.length - 1, Math.floor(p * rtts.length))].toFixed(1);
console.log(JSON.stringify({ path: ip ? 'ingress' : 'direct', n: rtts.length, min: rtts[0].toFixed(1), p50: q(0.5), p90: q(0.9), p99: q(0.99) }));
await room.leave(true);
process.exit(0);
