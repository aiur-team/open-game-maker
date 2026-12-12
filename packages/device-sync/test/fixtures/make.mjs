import { mkdirSync, writeFileSync } from 'node:fs';

import { canonicalize, createDeviceIdentity, DeviceStore, memoryPlatform, writeOgmsync } from '../../dist/device.js';

// RFC 8032 test vector 1 is public. It is used only in memory to generate the import fixture.
const seed = Buffer.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex');
let nextByte = 0;
const time = new Date('2026-12-12T12:00:00Z');
const platform = memoryPlatform({
  now: () => time,
  random: (count) => (count === 32 ? new Uint8Array(seed) : Uint8Array.from({ length: count }, () => ++nextByte & 255)),
});
createDeviceIdentity(platform, 'ogm-miyoo/0.3.0');
const profiles = ['Mia', 'Sam'].map((name, index) => ({
  profileId: `prf_${String(index + 1).padStart(26, '0')}`,
  name,
  color: '#4ea1ff',
  createdAt: time.toISOString(),
}));
platform.fs.writeAtomic('/OGM/data/profiles.json', canonicalize(profiles));
const store = DeviceStore.open(platform);
const games = [1, 2].map((index) => ({
  gameId: `g_${String(index).padStart(26, '0')}`,
  build: `bld_${String(index).padStart(26, '0')}`,
  release: `rel_${String(index).padStart(26, '0')}`,
}));
const paths = ['data/device.json', 'data/profiles.json', 'data/remote.json'];

for (let index = 0; index < 41; index += 1) {
  const game = games[index % 2];
  const profile = profiles[Math.floor(index / 2) % 2];
  store.appendScore({ ...game, profileId: profile.profileId, board: 'high', value: 100 + index * 11 });
}
for (const [index, game] of games.entries()) {
  paths.push(`data/${game.gameId}/scores.jsonl`);
  for (const [player, profile] of profiles.entries()) {
    const baseRevision = index === 0 && player === 0 ? 3 : 0;
    store.writeSave({
      ...game,
      profileId: profile.profileId,
      slot: 'auto',
      reason: 'pause',
      baseRevision,
      saveSchemaVersion: 1,
      data: { level: index + player + 1 },
    });
    paths.push(`data/${game.gameId}/saves/${profile.profileId}/auto.json`);
  }
}
platform.fs.writeAtomic(
  '/OGM/data/remote.json',
  canonicalize({
    v: 1,
    syncedThrough: 0,
    bests: [],
    profiles: [],
    saves: [{ gameId: games[0].gameId, profileId: profiles[0].profileId, slotId: 'auto', headRevision: 5 }],
  }),
);

const output = new URL('OGM/', import.meta.url);
function save(name, text) {
  const target = new URL(name, output);
  mkdirSync(new URL('./', target), { recursive: true });
  writeFileSync(target, text);
}
for (const path of paths) {
  const text = platform.fs.readText(`/OGM/${path}`);
  save(path, path.endsWith('.json') ? `${JSON.stringify(JSON.parse(text), null, 2)}\n` : text);
}
save('outbox/example.ogmsync', writeOgmsync(store));
