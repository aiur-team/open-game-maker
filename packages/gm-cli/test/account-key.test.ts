import { randomBytes } from 'node:crypto';
import { PassThrough } from 'node:stream';

import { expect, it } from 'vitest';

import { loginWithKey, readKey } from '../src/account/access-key.js';
import { fakeApp, filesBelow } from './account.fixture.js';
import { gm, tempDir } from './helpers.js';

type App = Awaited<ReturnType<typeof fakeApp>>;

/** A key as the app makes it, live there. */
function keyOf(app: App): string {
  const key = `oga1.agt_01KDN0000000000000000000A1.${randomBytes(32).toString('base64url')}`;
  app.state.live.add(key);
  return key;
}

function computer(env: Record<string, string> = {}) {
  const home = tempDir('gm-key-home-');
  const agent = async (...argv: string[]) => {
    const { code, out, err } = await gm(argv, { home, env: { PATH: '', ...env } });
    return { code, text: [...out, ...err].join('\n') };
  };
  const store = async (key: string, flags: Record<string, unknown> = {}) => {
    const out: string[] = [];
    const ctx = { cwd: home, home, env: { PATH: '', ...env }, json: false, out: (line: string) => out.push(line) };
    try {
      const code = await loginWithKey(ctx as never, { key: true, ...flags }, async () => key);
      return { code, text: out.join('\n') };
    } catch (error) {
      return { code: -1, text: (error as Error).message };
    }
  };
  return { home, agent, store };
}

it('stores a key like any other sign-in, for every agent on the computer', async () => {
  const app = await fakeApp();
  const { home, agent, store } = computer();
  const key = keyOf(app);
  const stored = await store(`${key}\n`, { app: `${app.origin}/agent.md` });
  expect(stored.text).toMatch(/signed in .* as Kim/u);
  expect(stored.text).not.toContain(key);
  expect((await agent('whoami')).text).toContain('Kim');
  expect(filesBelow(home).filter(({ text }) => text.includes(key))).toMatchObject([{ mode: 0o600 }]);
  expect((await store(key)).code).toBe(0);

  expect((await agent('logout')).code).toBe(0);
  expect(app.state.live.has(key)).toBe(false);
  expect(filesBelow(home).some(({ text }) => text.includes('oga1.'))).toBe(false);
});

it('works as the secret of a cloud service, which then wins over a stored one', async () => {
  const app = await fakeApp();
  const key = keyOf(app);
  const { agent, store } = computer({ OGM_AGENT_TOKEN: key, OGM_APP_ORIGIN: app.origin });
  expect((await agent('whoami')).text).toContain('Kim');
  expect((await store(keyOf(app))).text).toMatch(/OGM_AGENT_TOKEN is set/u);
});

it('keeps a sign-in that works, and replaces one that ended', async () => {
  const app = await fakeApp();
  const { home, store } = computer({ OGM_APP_ORIGIN: app.origin });
  const [first, second] = [keyOf(app), keyOf(app)];
  await store(first);
  const kept = await store(second);
  expect(kept.text).toMatch(/already signed in .*gm logout/u);
  expect(filesBelow(home).some(({ text }) => text.includes(second))).toBe(false);
  expect((await store(second, { app: 'https://other.example' })).text).toMatch(/signed in at .*gm logout/u);
  app.state.live.delete(first);
  expect((await store(second)).code).toBe(0);
  expect(filesBelow(home).some(({ text }) => text.includes(second))).toBe(true);
});

it('stores nothing and repeats nothing of what is no key', async () => {
  const app = await fakeApp();
  const { home, agent, store } = computer({ OGM_APP_ORIGIN: app.origin });
  const key = keyOf(app);
  for (const wrong of ['', key.slice(0, -4), `Bearer ${key}`]) {
    const { code, text } = await store(wrong);
    expect(code).toBe(-1);
    expect(text).toMatch(/not a whole access key/u);
    if (wrong) expect(text).not.toContain(wrong);
  }
  expect(app.state.requests).toEqual([]);
  app.state.live.clear();
  expect((await store(key)).text).toMatch(/does not know this key.*Settings > Agents/u);
  for (const argv of [['--key', key], [key], [`--key=${key}`]]) {
    const { code, text } = await agent('login', ...argv);
    expect(code).toBe(2);
    expect(text).not.toContain('oga1.');
  }
  expect((await store(key, { wait: true })).text).toMatch(/without --wait/u);
  expect(filesBelow(home).some(({ text }) => text.includes('oga1.'))).toBe(false);
  expect((await computer().store(key)).text).toMatch(/Try: gm login --key --app/u);
});

it('reads the key from a pipe, and asks for it on a terminal without showing it', async () => {
  const piped = new PassThrough();
  /* A pipe that stays open must not keep gm waiting. */
  piped.write('the-key\nmore');
  expect(await readKey({ input: piped, output: process.stderr })).toBe('the-key');
  const empty = new PassThrough();
  empty.end();
  expect(await readKey({ input: empty, output: process.stderr })).toBe('');

  const raw: boolean[] = [];
  const typed = Object.assign(new PassThrough(), { isTTY: true, setRawMode: (on: boolean) => raw.push(on) });
  const shown: string[] = [];
  const answer = readKey({ input: typed, output: { write: (text: string) => shown.push(text) } });
  typed.write('the-kex\u007Fy\r');
  expect(await answer).toBe('the-key');
  expect(shown.join('')).toMatch(/access key.*\n$/u);
  expect(shown.join('')).not.toContain('the-k');
  /* Raw mode is what stops the terminal itself from showing it. */
  expect(raw).toEqual([true, false]);
});
