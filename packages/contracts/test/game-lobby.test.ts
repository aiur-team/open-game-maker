import { expect, it } from 'vitest';

import { builtGameManifestSchema, gameManifestSchema, gameToHostSchema } from '../src/index.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const gameJson = emittedValidator('game.v1');
const bridgeJson = emittedValidator('bridge.v1');

it('tells the app that a game shows its own lobby, and never lets a bad value stop a published game', () => {
  const manifest = loadJson<Record<string, unknown>>('fixtures/game.v1.json');
  expect(gameManifestSchema.parse(manifest).lobbyInGame).toBeUndefined();
  for (const lobbyInGame of [true, false]) {
    expect(gameManifestSchema.parse({ ...manifest, lobbyInGame }).lobbyInGame).toBe(lobbyInGame);
    expect(builtGameManifestSchema.parse({ ...manifest, lobbyInGame }).lobbyInGame).toBe(lobbyInGame);
    expect(gameJson({ ...manifest, lobbyInGame })).toBe(true);
  }
  for (const lobbyInGame of ['yes', 1, null]) {
    expect(gameManifestSchema.safeParse({ ...manifest, lobbyInGame }).success).toBe(false);
    expect(gameJson({ ...manifest, lobbyInGame })).toBe(false);
    expect(builtGameManifestSchema.parse({ ...manifest, lobbyInGame }).lobbyInGame).toBeUndefined();
  }
});

it.each([
  [true, true],
  [undefined, undefined],
  ['yes', undefined],
])('reads the lobby claim %j of a game that reports ready as %j', (lobbyInGame, read) => {
  const ready = loadJson<{ payload: { manifest: object } }>('fixtures/bridge-ready.v1.json');
  const manifest = { ...ready.payload.manifest, ...(lobbyInGame === undefined ? {} : { lobbyInGame }) };
  const message = { ...ready, payload: { ...ready.payload, manifest } };
  const parsed = gameToHostSchema.parse(message);
  expect(parsed.t === 'ready' && parsed.payload.manifest.lobbyInGame).toBe(read);
  expect(bridgeJson(message)).toBe(true);
});
