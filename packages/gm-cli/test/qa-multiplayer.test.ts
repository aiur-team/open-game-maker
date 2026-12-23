import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { countConsoleErrors } from '../src/qa-multiplayer-browser.js';
import { multiplayerOrigin, qaRoles, sessionPaths, validMatchEvidence } from '../src/qa-multiplayer-config.js';
import type { QaPage } from '../src/qa-multiplayer-types.js';

const attack = { id: 'epoch:1:7:attack', from: 0, to: 1 };

describe('multiplayer QA configuration', () => {
  it('always refuses public app origins, including an environment override', () => {
    const env = { OGM_QA_ALLOW_PUBLIC: '1' };
    for (const origin of ['https://makeopen.games', 'https://weaver.makeopen.games', 'https://demo.netlify.app'])
      expect(() => multiplayerOrigin(origin, env)).toThrow();
    expect(multiplayerOrigin('http://127.0.0.1:4321', env)).toBe('http://127.0.0.1:4321');
  });

  it('requires two different existing storage states, including through symlinks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'multiplayer-states-'));
    const maker = join(dir, 'maker.json');
    const player = join(dir, 'player.json');
    const alias = join(dir, 'alias.json');
    writeFileSync(maker, '{}');
    writeFileSync(player, '{}');
    symlinkSync(maker, alias);
    expect(sessionPaths({ OGM_QA_MAKER_STORAGE_STATE: maker, OGM_QA_PLAYER_STORAGE_STATE: player }, dir)).toEqual([
      maker,
      player,
    ]);
    expect(() =>
      sessionPaths({ OGM_QA_MAKER_STORAGE_STATE: maker, OGM_QA_PLAYER_STORAGE_STATE: alias }, dir),
    ).toThrow();
    expect(() => sessionPaths({}, dir)).toThrow();
    const admin = { OGM_QA_ADMIN_STORAGE_STATE: maker, OGM_QA_QA_STORAGE_STATE: player };
    expect(sessionPaths(admin, dir, ['admin', 'qa'])).toEqual([maker, player]);
    expect(() => sessionPaths(admin, dir)).toThrow('storage state is required');
  });

  it('plays only as different fixed QA accounts', () => {
    expect(qaRoles('admin,qa')).toEqual(['admin', 'qa']);
    for (const roles of ['maker,maker', 'maker,kevin', '', undefined]) expect(() => qaRoles(roles)).toThrow('--roles');
  });

  it('accepts only the same cross-seat attack on both clients and two end screens', () => {
    expect(validMatchEvidence({ attacks: [attack, { ...attack }], ended: [true, true] })).toBe(true);
    expect(validMatchEvidence({ attacks: [attack, { ...attack, id: 'different' }], ended: [true, true] })).toBe(false);
    expect(validMatchEvidence({ attacks: [attack, { ...attack, from: 1 }], ended: [true, true] })).toBe(false);
    expect(validMatchEvidence({ attacks: [attack, attack], ended: [true, false] })).toBe(false);
  });
});

it('counts console errors and names only the failed route', () => {
  const handlers = new Map<string, (...args: any[]) => void>();
  const errors = { count: 0, seen: [] as string[] };
  countConsoleErrors(
    { on: (name: string, handler: (...args: any[]) => void) => handlers.set(name, handler) } as unknown as QaPage,
    errors,
  );
  handlers.get('pageerror')?.(new Error('private details'));
  const failed = (url: string) =>
    handlers.get('console')?.({
      type: () => 'error',
      text: () => 'Failed to load resource: the server responded with a status of 403 ()',
      location: () => ({ url }),
    });
  failed('https://preview.test:8444/api/v1/me/executor/thread?after=secret');
  failed('https://preview.test:8444/join/Zk3xQm9vTq2LrB7nYw1aUe');
  failed('https://preview.test:8444/api/v1/rooms/room_01ABC/invites');
  expect(errors).toEqual({
    count: 4,
    seen: ['script error', '403 /api/v1/me/executor/thread', '403 /join/*', '403 /api/v1/rooms/*/invites'],
  });

  /* The app covers a game with "Try again" and reports the cause: the cause is kept, anything that could be private is not. */
  const events = [
    { kind: 'heartbeat' },
    { kind: 'crash', crash: 'try_again', message: 'dropped: tooLarge=0 rateLimited=1 invalid=0' },
    { kind: 'crash', crash: 'try_again', message: 'apply_failed: globals.presentation: expected number' },
    { kind: 'crash', crash: 'app_error', message: 'TypeError: could not open https://preview.test/join/secret' },
  ];
  handlers.get('request')?.({
    method: () => 'POST',
    url: () => 'https://preview.test:8444/api/v1/telemetry/client-events',
    postData: () => JSON.stringify({ events }),
  });
  expect(errors.count).toBe(7);
  expect(errors.seen.slice(4)).toEqual([
    'app: try_again dropped: tooLarge=0 rateLimited=1 invalid=0',
    'app: try_again apply_failed: globals.presentation: expected number',
    'app: app_error',
  ]);
});
