// Host side of compose-test.sh and of ogm-railway-deploy's check: asks the API for a room as the QA user (the API creates
// it on the rooms service over the private network), then joins that room at the rooms address with the grant.
// usage: node smoke-client.mjs <api origin> <rooms origin>   (stdin: smoke-seed.mjs output)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(new URL('../../services/rooms/package.json', import.meta.url));
const { Client } = require('@colyseus/sdk');

const [apiOrigin, roomsOrigin] = process.argv.slice(2);
const { cookie, gameId } = JSON.parse(readFileSync(0, 'utf8'));
const response = await fetch(`${apiOrigin}/api/v1/games/${gameId}/rooms`, {
  method: 'POST',
  headers: { cookie, 'content-type': 'application/json', origin: apiOrigin },
  body: JSON.stringify({ branchId: 'main', buildId: 'fixture-build' }),
});
if (!response.ok) throw new Error(`room grant refused: HTTP ${response.status} ${await response.text()}`);
const { roomId, grant, pin, roomsUrl } = await response.json();
// Players connect to the address in the grant (OGM_ROOMS_PUBLIC_URL on the API), so it has to be these rooms.
if (roomsUrl.replace(/\/$/u, '') !== roomsOrigin)
  throw new Error(`the grant sends players to ${roomsUrl}, not to ${roomsOrigin}`);
console.log(`PASS room grant for ${roomId}`);

const room = await new Client(roomsOrigin.replace(/^http/u, 'ws')).joinById(roomId, {
  grant,
  buildId: pin.buildId,
  protocol: 1,
});
const welcome = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('no welcome within 10 s')), 10_000);
  room.onMessage('welcome', (message) => (clearTimeout(timer), resolve(message)));
});
console.log(`PASS rooms accepted the grant (playerIndex ${welcome.you.playerIndex})`);
await room.leave();
process.exit(0);
