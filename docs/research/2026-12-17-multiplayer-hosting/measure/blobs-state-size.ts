// Blobs seat-state message size and how well WebSocket deflate compresses the stream.
// Two seats play 90 s with seeded random inputs; every 6 ticks (10 Hz) each seat's owned slice is wrapped exactly as the
// SDK publishes it: net.state {epoch, seat, tick, seq, data: base64(JSON {tick, state})}.
// usage: from games/blobs in an open-games checkout, with '@blobs' replaced by that directory:
//   npx tsx <this file>
import { ATTACK_TABLE } from '@blobs/src/data/attacks.js';
import { ATTACK_V1 } from '@blobs/src/features/rules/attack/index.js';
import { MATCH_V1 } from '@blobs/src/data/match.js';
import { createMatchLifecycle } from '@blobs/src/features/rules/match.js';
import { matchStateFor } from '@blobs/tests/support/match.js';
import { applyInput, captureOwned, createPlayers, stepMatch } from '@blobs/src/features/rules/state.js';
const SEATS = [0, 1] as const;
let round = 0;
const newRound = () => matchStateFor(SEATS, createPlayers(SEATS, ['tetromino', 'colour-pair'], 1234 + round), 1234 + round);
let state = newRound();
const lifecycle = createMatchLifecycle(MATCH_V1, { next: () => 1 });
/* Mostly steering, rarely a hard drop, so a board lasts like a casual player's instead of topping out in seconds. */
const acts = ['left', 'right', 'rotateCW', 'left', 'right', 'softDrop', 'hardDrop'];
let r = 7; const rnd = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const sizes: number[] = []; let seq = 0; const msgs: string[] = [];
for (let tick = 0; tick < 60 * 90; tick++) {
  /* A topped-out board stops changing and would flatter compression: start a fresh round instead. */
  if (SEATS.some((s) => (captureOwned(state, s) as { board?: { toppedOut?: boolean } } | undefined)?.board?.toppedOut)) {
    round += 1;
    state = newRound();
  }
  for (const s of SEATS) if (rnd() < 0.08) applyInput(state, { playerIndex: s, tick, source: 'keyboard', actions: { [acts[Math.floor(rnd() * acts.length)]]: true } } as never);
  stepMatch(state, lifecycle, ATTACK_V1, [ATTACK_TABLE] as never);
  if (tick % 6 === 0) for (const s of SEATS) {
    const snap = { tick, state: captureOwned(state, s) };
    const data = Buffer.from(JSON.stringify(snap)).toString('base64');
    { const m = JSON.stringify({ epoch: 1, seat: s, tick, seq: ++seq, data }); sizes.push(m.length); if (s === 0) msgs.push(m); }
  }
}
sizes.sort((a, b) => a - b);
console.log(JSON.stringify({ n: sizes.length, min: sizes[0], p50: sizes[sizes.length >> 1], p90: sizes[Math.floor(sizes.length * 0.9)], max: sizes.at(-1) }));

import zlib from 'node:zlib';
const d = zlib.createDeflateRaw({ windowBits: 15, memLevel: 8 }); let out = 0; const chunks: Buffer[] = [];
d.on('data', (c: Buffer) => { out += c.length; });
for (const m of msgs) { d.write(m); await new Promise((res) => d.flush(zlib.constants.Z_SYNC_FLUSH, res)); }
const raw = msgs.reduce((a, m) => a + m.length, 0);
console.log(JSON.stringify({ deflateContextTakeover: { raw, compressed: out, ratio: +(out / raw).toFixed(3) } }));
let solo = 0; for (const m of msgs) solo += zlib.deflateRawSync(m).length;
console.log(JSON.stringify({ deflatePerMessage: { compressed: solo, ratio: +(solo / raw).toFixed(3) } }));
const unique = new Set(msgs.map((m) => JSON.stringify(JSON.parse(Buffer.from(JSON.parse(m).data, 'base64').toString()).state)));
console.log(JSON.stringify({ rounds: round + 1, uniqueSeat0Slices: unique.size, of: msgs.length }));
