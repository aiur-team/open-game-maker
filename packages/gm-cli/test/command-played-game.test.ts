import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { playedGame } from '../src/command-playables.js';
import { tempDir } from './helpers.js';

const TOKEN = vi.hoisted(() => ({ app: 'https://app.example.test', token: 'secret', from: 'environment' as const }));
const signedIn = vi.hoisted(() => ({ value: true }));
vi.mock('../src/account/store.js', () => ({ readCredential: () => (signedIn.value ? TOKEN : undefined) }));
vi.mock('../src/account/sign-in.js', () => ({ whoIs: async () => ({ games: [{ slug: 'forest' }] }) }));

afterEach(() => {
  signedIn.value = true;
});

function checkout(isGame: boolean) {
  const root = tempDir('gm-played-game-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  if (isGame) writeFileSync(join(root, 'gm.manifest.json'), '{}');
  const err = vi.fn();
  const ask = (flags: Record<string, unknown>, job: string | null = null) =>
    playedGame({ cwd: root, err } as unknown as GmContext, { playable: ['a=speed=slow'], ...flags }, root, job);
  return { err, ask };
}

// #5035: a request of the core repository belongs to no game, so its choices could never be played.
it('asks for the game outside a game, and only there', async () => {
  await expect(checkout(false).ask({})).rejects.toThrow("outside a game's own repository");
  expect(await checkout(false).ask({ playable: [] })).toBeUndefined();
  expect(await checkout(false).ask({}, 'j_1')).toBeUndefined();
  expect(await checkout(true).ask({})).toBeUndefined();
  await expect(checkout(true).ask({ game: 'forest' })).rejects.toThrow('plays its own game');
});

it('refuses a game that the signed-in person does not have', async () => {
  const { ask, err } = checkout(false);
  expect(await ask({ game: 'forest' })).toBe('forest');
  await expect(ask({ game: 'nowhere' })).rejects.toThrow('there is no game "nowhere"');
  expect(err).not.toHaveBeenCalled();
  signedIn.value = false;
  expect(await ask({ game: 'nowhere' })).toBe('nowhere');
  expect(err).toHaveBeenCalledWith(expect.stringContaining('not signed in'));
});
