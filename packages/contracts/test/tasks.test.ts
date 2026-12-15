import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toJSONSchema } from 'zod';
import { TaskIdentity } from '../src/tasks.js';
import { TaskIdentity as BrowserTaskIdentity } from '../src/browser.js';
import { TaskIdentity as PackageTaskIdentity } from '../src/index.js';
import { emittedValidator } from './json-schema.js';

const game = {
  source: 'game',
  daemon: 'game-daemon',
  repo: 'games/example',
  ticket: '42',
  command_id: 'dec_c864948069f8a1f4',
  game_id: 'g_00000000-0000-4000-8000-000000000002',
  action: {
    job_id: 'j_00000000-0000-4000-8000-000000000003',
    local_alias: 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  },
};
const core = { source: 'core', daemon: 'pc', repo: 'core/repo', ticket: '42', command_id: game.command_id };
const invalid = [
  { ...game, repo: '' },
  { ...game, repo: undefined },
  { ...game, repo: 'games' },
  { ...game, repo: './..' },
  { ...game, repo: 'games/repo?other' },
  { ...game, repo: 'Games/Example' },
  { ...game, ticket: '' },
  { ...game, ticket: undefined },
  { ...game, ticket: '0' },
  { ...game, command_id: '' },
  { ...game, command_id: undefined },
  { ...game, command_id: 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV' },
  { ...game, command_id: 'report:123' },
  { ...game, daemon: ' ' },
  { ...game, daemon: '../../core' },
  { ...game, game_id: 'j_00000000-0000-4000-8000-000000000003' },
  { ...game, game_id: `g_${'-'.repeat(36)}` },
  { ...game, action: { ...game.action, job_id: `j_${'-'.repeat(36)}` } },
  { ...game, action: { ...game.action, local_alias: game.game_id } },
  { ...game, action: { local_alias: game.action.local_alias } },
  { ...game, action: { ...game.action, local_alias: 'cp_local' } },
  { ...game, action: { ...game.action, local_alias: 'dec_0123456789abcdef' } },
  { ...core, daemon: 'other' },
  { ...core, action: game.action },
];

describe('Tasks identity contract', () => {
  it('keeps game and core scope and the job-bound action alias', () => {
    expect(TaskIdentity.parse(game)).toEqual(game);
    expect(TaskIdentity.parse(core)).toEqual(core);
    expect(BrowserTaskIdentity).toBe(TaskIdentity);
    expect(PackageTaskIdentity).toBe(TaskIdentity);
  });

  it('retains daemon and game scope when Command IDs collide', () => {
    const other = { ...game, daemon: 'other-daemon', game_id: 'g_00000000-0000-4000-8000-000000000004' };
    expect(TaskIdentity.parse(other)).not.toEqual(TaskIdentity.parse(game));
  });

  it.each(invalid)('rejects an invalid identity: %o', (value) => {
    expect(TaskIdentity.safeParse(value).success).toBe(false);
  });

  it('emits the same accepted and rejected identities for non-TypeScript consumers', () => {
    const emitted = JSON.parse(
      readFileSync(new URL('../schemas/tasks.identity.v1.json', import.meta.url), 'utf8'),
    ) as unknown;
    expect(emitted).toEqual({
      ...toJSONSchema(TaskIdentity, { target: 'draft-2020-12' }),
      $id: 'https://open-game-maker-2000.local/schemas/tasks.identity.v1.json',
    });
    const validate = emittedValidator('tasks.identity.v1');
    const fixture = JSON.parse(
      readFileSync(new URL('../fixtures/tasks/identity.json', import.meta.url), 'utf8'),
    ) as unknown;
    const legacy = { ...game, action: { ...game.action, local_alias: 'm_00000000-0000-4000-8000-000000000004' } };
    const native = { ...game, action: { job_id: game.action.job_id } };
    const fork = { ...game, game_id: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV' };
    const withoutAction = Object.fromEntries(Object.entries(game).filter(([key]) => key !== 'action'));
    const olderAliases = ['01ARZ3NDEKTSV4RRFFQ69G5FAV', 'm_00000000000040008000000000000004'].map((local_alias) => ({
      ...game,
      action: { ...game.action, local_alias },
    }));
    const longDaemon = { ...game, daemon: 'a'.repeat(49) };
    const longTicket = { ...core, ticket: '1234567890123456789' };
    for (const value of [
      game,
      core,
      { ...core, daemon: 'core' },
      { ...game, repo: 'games/example_2' },
      legacy,
      native,
      fork,
      withoutAction,
      ...olderAliases,
      longDaemon,
      longTicket,
      fixture,
    ]) {
      expect(TaskIdentity.safeParse(value).success).toBe(true);
      expect(validate(value)).toBe(true);
    }
    for (const value of invalid) {
      expect(TaskIdentity.safeParse(value).success).toBe(false);
      expect(validate(value)).toBe(false);
    }
  });
});
