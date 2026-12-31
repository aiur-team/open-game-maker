import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { login } from '../src/account/sign-in.js';
import { userRequest } from '../src/account/client.js';
import { publishChildEnv } from '../src/publish-sandbox.js';
import { fakeApp, filesBelow } from './account.fixture.js';
import { gm, tempDir } from './helpers.js';

type App = Awaited<ReturnType<typeof fakeApp>>;

/** One computer: a home that several agents share, each in a folder of its own. */
function computer(app: App, env: Record<string, string> = {}) {
  const home = tempDir('gm-account-home-');
  const events = join(home, 'events.jsonl');
  const shown: string[] = [];
  const keep = <T extends { out: string[]; err: string[] }>(result: T) => {
    shown.push(...result.out, ...result.err);
    return { ...result, text: [...result.out, ...result.err].join('\n') };
  };
  const agent = async (...argv: string[]) =>
    keep(await gm(argv, { home, env: { PATH: '', GM_EVENTS_FILE: events, ...env } }));
  /** `gm login` without the real pauses between two polls. */
  const wait = async (flags: Record<string, unknown> = {}) => {
    const out: string[] = [];
    const paused: number[] = [];
    const ctx = { cwd: home, home, env: { PATH: '', ...env }, json: false, limit: 10, emit: () => {} };
    const sleep = async (ms: number) => void paused.push(ms);
    try {
      const code = await login(
        { ...ctx, out: (line: string) => out.push(line), err: (line: string) => out.push(line) } as never,
        { wait: true, ...flags },
        { sleep },
      );
      return { ...keep({ code, out, err: [] }), paused };
    } catch (error) {
      return { ...keep({ code: -1, out, err: [(error as Error).message] }), paused };
    }
  };
  const signIn = async () => {
    await agent('login', '--app', `${app.origin}/agent.md`);
    app.state.polls = ['ok'];
    expect((await wait()).code).toBe(0);
  };
  return { home, agent, wait, signIn, shown };
}

const credential = (app: App) => app.state.secrets.find((secret) => secret.startsWith('oga1.'))!;

it('signs a computer in once, for every agent on it', async () => {
  const app = await fakeApp();
  const { home, agent, wait, shown } = computer(app);
  const first = await agent('login', '--app', `${app.origin}/agent.md`);
  expect(first.code).toBe(0);
  expect(first.text).toContain(`${app.origin}/connect/agent?code=BCDF-GHJL`);
  expect(first.text).toContain('gm login --wait');
  expect(app.state.started[0]).toMatchObject({ clientName: 'Game Maker command line' });

  /* A second agent that asks meanwhile shows the same link, so the person approves once. */
  expect((await agent('login')).text).toContain('code=BCDF-GHJL');
  expect(app.state.started).toHaveLength(1);

  app.state.polls = ['authorization_pending', 'down', 'slow_down', 'ok'];
  const finished = await wait();
  expect(finished.text).toMatch(/signed in .* as Kim/u);
  expect(finished.paused).toEqual([5000, 5000, 10_000]);

  const who = await agent('whoami');
  expect(who.code).toBe(0);
  expect(who.text).toMatch(/Kim[\s\S]*maker[\s\S]*star-garden/u);
  expect(JSON.parse((await agent('whoami', '--json')).out[0]!)).toMatchObject({ app: app.origin, role: 'maker' });
  expect((await agent('login')).text).toContain('already signed in');
  expect(app.state.started).toHaveLength(1);

  const files = filesBelow(home);
  const holding = files.filter(({ text }) => text.includes(credential(app)));
  expect(holding.map(({ mode }) => mode)).toEqual([0o600]);
  for (const secret of app.state.secrets) expect(shown.join('\n')).not.toContain(secret);
  expect(files.find(({ path }) => path.endsWith('events.jsonl'))?.text ?? '').not.toContain('oga1.');
  /* The code that buys a credential goes once it is used. */
  expect(files.some(({ text }) => text.includes('ogs1.'))).toBe(false);
});

it('uses the system keychain where there is one, and says so when it is out of reach', async () => {
  const app = await fakeApp();
  const bin = tempDir('gm-account-bin-');
  const vault = join(bin, 'vault');
  const seen = join(bin, 'arguments');
  /* Both tools, as this test may run on either system: `security -i` reads its command, `secret-tool` the secret. */
  const script = `#!/bin/sh
PATH=/usr/bin:/bin
echo "$@" >> '${seen}'
case "$1" in
  store) cat > '${vault}' ;;
  -i) sed 's/.* -w //' | tr -d '\\n' > '${vault}' ;;
  lookup|find-generic-password) cat '${vault}' ;;
  clear|delete-generic-password) rm '${vault}' ;;
esac
`;
  for (const name of ['secret-tool', 'security']) {
    writeFileSync(join(bin, name), script);
    chmodSync(join(bin, name), 0o755);
  }
  const { home, agent, signIn } = computer(app, { PATH: bin });
  await signIn();
  expect(filesBelow(home).some(({ text }) => text.includes('oga1.'))).toBe(false);
  expect(filesBelow(bin).find(({ path }) => path === vault)!.text).toBe(credential(app));
  expect(filesBelow(bin).find(({ path }) => path === seen)!.text).not.toContain('oga1.');
  expect((await agent('whoami')).code).toBe(0);

  const elsewhere = await gm(['whoami'], { home, env: { PATH: '' } });
  expect(elsewhere.code).toBe(2);
  expect(elsewhere.err.join('\n')).toMatch(/keychain.*Try: .*gm login/u);

  expect((await agent('logout')).code).toBe(0);
  expect(existsSync(vault)).toBe(false);
});

it('gives a cloud token once and keeps no copy', async () => {
  const app = await fakeApp();
  const { home, agent, wait, signIn, shown } = computer(app);
  await signIn();
  const own = credential(app);
  expect((await agent('login', '--for-cloud')).text).toContain('gm login --for-cloud --wait');
  expect(app.state.started[1]!.machineName).toBe('a cloud service');
  app.state.polls = ['ok'];
  const { text } = await wait({ 'for-cloud': true });
  const token = app.state.secrets.at(-1)!;
  expect(token).not.toBe(own);
  expect(text.split(token)).toHaveLength(2);
  expect(text).toContain(`OGM_AGENT_TOKEN=${token}`);
  expect(text).toContain(`OGM_APP_ORIGIN=${app.origin}`);
  expect(text).toMatch(/must allow .*127\.0\.0\.1/u);
  expect(text).toContain(`${app.origin}/settings/agents`);
  expect(filesBelow(home).some((file) => file.text.includes(token))).toBe(false);
  expect(shown.join('\n').split(token)).toHaveLength(2);
  expect((await wait({ 'for-cloud': true })).text).toMatch(/no sign-in is waiting.*gm login --for-cloud/u);

  /* A new cloud machine has only the two settings. */
  const cloud = computer(app, { OGM_AGENT_TOKEN: token, OGM_APP_ORIGIN: app.origin });
  expect((await cloud.agent('whoami')).text).toContain('Kim');
  expect((await cloud.agent('login')).text).toContain('already signed in');
  expect((await cloud.agent('logout')).text).toMatch(/OGM_AGENT_TOKEN.*settings\/agents/u);
  expect(app.state.live.has(token)).toBe(true);
  app.state.live.delete(token);
  for (const command of ['whoami', 'login']) {
    const ended = await cloud.agent(command);
    expect(ended).toMatchObject({ code: 2, out: [] });
    expect(ended.err).toHaveLength(1);
    expect(ended.text).toMatch(/ended or expired.*Try: gm login --for-cloud.*OGM_AGENT_TOKEN/u);
  }
  expect(filesBelow(cloud.home).some((file) => file.text.includes('oga1.'))).toBe(false);
  expect(cloud.shown.join('\n')).not.toContain(token);
  /* A game's own build script gets no credential. */
  expect(publishChildEnv({ OGM_AGENT_TOKEN: token })).not.toHaveProperty('OGM_AGENT_TOKEN');
});

it('says in one sentence that a sign-in ended, and how to sign in again', async () => {
  const app = await fakeApp();
  const { agent, signIn, shown } = computer(app);
  await signIn();
  app.state.live.clear();
  const ended = await agent('whoami');
  expect(ended).toMatchObject({ code: 2, out: [] });
  expect(ended.err).toEqual([`the sign-in at ${app.origin} ended or expired. Try: gm login`]);
  expect((await agent('login')).text).toContain('/connect/agent?code=');
  expect(app.state.started).toHaveLength(2);
  for (const secret of app.state.secrets) expect(shown.join('\n')).not.toContain(secret);
});

it.each([
  ['access_denied', /refused/u],
  ['expired_token', /nobody approved/u],
  ['invalid_grant', /already used/u],
] as const)('ends the wait on %s, and the next login starts afresh', async (answer, says) => {
  const app = await fakeApp();
  const { agent, wait } = computer(app);
  await agent('login', '--app', app.origin);
  app.state.polls = [answer];
  const { code, text } = await wait();
  expect(code).toBe(-1);
  expect(text).toMatch(says);
  expect(text).toContain('Try: gm login');
  await agent('login', '--app', app.origin);
  expect(app.state.started).toHaveLength(2);
});

it('signs out here and at the app, and keeps the sign-in when the app cannot be told', async () => {
  const app = await fakeApp();
  const { home, agent, signIn } = computer(app);
  await signIn();
  const [token] = app.state.live;
  app.state.on = false;
  expect((await agent('logout')).code).not.toBe(0);
  app.state.on = true;
  expect((await agent('whoami')).code).toBe(0);
  expect((await agent('logout')).code).toBe(0);
  expect(app.state.live.has(token!)).toBe(false);
  expect(filesBelow(home).some(({ text }) => text.includes('oga1.'))).toBe(false);
  const out = await agent('whoami');
  expect(out.code).toBe(2);
  expect(out.text).toMatch(/not signed in.*Try: gm login --app/u);
  expect((await agent('logout')).text).toContain('not signed in');
});

it('never puts an internal token in the place of a sign-in', async () => {
  const app = await fakeApp();
  const internal = 'internal-token-of-the-host';
  const { home, agent, signIn } = computer(app, { OGM_INTERNAL_TOKEN: internal, OGM_API_PORT: '1' });
  mkdirSync(join(home, '.config/ogm/env'), { recursive: true });
  writeFileSync(join(home, '.config/ogm/env/api.env'), `OGM_INTERNAL_TOKEN=${internal}\n`);
  expect((await agent('whoami')).text).toContain('not signed in');
  expect(app.state.requests).toEqual([]);
  await signIn();
  await agent('whoami');
  expect(JSON.stringify(app.state.requests)).not.toContain(internal);
  expect(app.state.requests.every((request) => request.internal === undefined)).toBe(true);
});

it('refuses, without repeating a secret, what cannot be a sign-in', async () => {
  const app = await fakeApp();
  const broken = computer(app, { OGM_AGENT_TOKEN: 'oga1.not-a-whole-token\nx', OGM_APP_ORIGIN: app.origin });
  const result = await broken.agent('whoami');
  expect(result.code).toBe(2);
  expect(result.text).toContain('OGM_AGENT_TOKEN');
  expect(result.text).not.toContain('not-a-whole');
  const { agent, signIn } = computer(app);
  expect((await agent('login')).text).toMatch(/Try: gm login --app/u);
  expect((await agent('login', '--app', 'http://example.com')).text).toMatch(/https/u);
  expect((await agent('login', '--wait')).text).toMatch(/no sign-in is waiting.*Try: gm login/u);
  app.state.on = false;
  expect((await agent('login', '--app', app.origin)).text).toMatch(/does not let agents sign in/u);
  app.state.on = true;
  /* Turned off while somebody waits: that is an answer, not an outage to sit out. */
  const waiting = computer(app);
  await waiting.agent('login', '--app', app.origin);
  app.state.on = false;
  const stopped = await waiting.wait();
  expect(stopped).toMatchObject({ code: -1, paused: [] });
  expect(stopped.text).toMatch(/does not let agents sign in/u);
  app.state.on = true;
  await signIn();
  expect((await agent('login', '--app', 'https://other.example')).text).toMatch(/signed in at .*Try: gm logout/u);
});

it('tells an agent which routes stay with its owner', async () => {
  const app = await fakeApp();
  const { home, signIn } = computer(app);
  await signIn();
  const ctx = { home, env: { PATH: '' } } as never;
  await expect(userRequest(ctx, '/me/passkeys')).rejects.toThrow(/only .* themselves/u);
});
