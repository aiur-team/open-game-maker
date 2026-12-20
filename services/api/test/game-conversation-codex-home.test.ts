import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { conversationCodexHome } from '../src/game-conversation/codex-home.js';

let home: string;
afterEach(() => rm(home, { recursive: true, force: true }));

async function fresh() {
  home = await mkdtemp(join(tmpdir(), 'codex-home-'));
  return { login: join(home, '.codex/auth.json'), link: join(home, '.local/state/ogm/conversation-codex/auth.json') };
}

// The API may start before the shared Codex login exists: the chats must pick it up once it does, without a restart.
it('links the shared login path, so a login made later is used', async () => {
  const { login, link } = await fresh();
  conversationCodexHome(home);
  expect(await readlink(link)).toBe(login);
  await mkdir(join(home, '.codex'));
  await writeFile(login, '{"later":true}');
  expect(await readFile(link, 'utf8')).toBe('{"later":true}');
  conversationCodexHome(home);
  expect(await readlink(link)).toBe(login);
});

it('replaces a link to anywhere else but keeps a login placed in the home by hand', async () => {
  const { login, link } = await fresh();
  conversationCodexHome(home);
  await rm(link);
  await symlink('/nonexistent/auth.json', link);
  conversationCodexHome(home);
  expect(await readlink(link)).toBe(login);

  await rm(link);
  await writeFile(link, '{"own":true}');
  conversationCodexHome(home);
  expect(await readFile(link, 'utf8')).toBe('{"own":true}');
});
