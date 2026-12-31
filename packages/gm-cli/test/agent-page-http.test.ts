import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AgentSignInRequestSchema } from '@ogm/contracts/agents';
import { expect, it } from 'vitest';

import { fakeApp, filesBelow } from './account.fixture.js';

const page = readFileSync(fileURLToPath(new URL('../../../apps/web/public/agent.md', import.meta.url)), 'utf8');
const section = page.split('### Without gm\n')[1]?.split(/^#{2,3} /mu)[0] ?? '';
const [start, wait] = [...section.matchAll(/```sh\n(.*?)```/gsu)].map((match) => match[1]!);

/** Runs the commands of the page as an agent does, each in a shell of its own, against an app that checks the contract. */
async function agent() {
  const app = await fakeApp();
  const home = mkdtempSync(join(tmpdir(), 'ogm-agent-page-'));
  const slept = join(home, 'slept');
  writeFileSync(join(home, 'sleep'), `#!/bin/sh\necho "$1" >> '${slept}'\n`);
  chmodSync(join(home, 'sleep'), 0o755);
  const shown: string[] = [];
  const run = (script: string) =>
    new Promise<string>((done, fail) => {
      const text = script.replaceAll('<the app>', app.origin);
      // eslint-disable-next-line no-restricted-properties -- the commands of the page need this computer's tools
      const env = { PATH: `${home}:${process.env.PATH}`, HOME: home };
      execFile('sh', ['-c', text], { env, timeout: 20_000 }, (error, stdout, stderr) => {
        shown.push(stdout, stderr);
        if (error) fail(error);
        else done(stdout);
      });
    });
  const kept = () => filesBelow(home).filter(({ path }) => path.includes('ogm-sign-in'));
  return { ...app, run, shown, kept, sleeps: () => readFileSync(slept, 'utf8').trim().split('\n').map(Number) };
}

it('names the way to the link before the install', () => {
  const top = page.split('## Install')[0]!;
  expect(top).toContain('gm login');
  expect(top).toContain('/api/v1/agents/sign-ins');
});

it('signs in with the plain requests of the page, and shows the link and the code alone', async () => {
  const { run, state, shown, kept, sleeps, origin } = await agent();
  const link = await run(start!);
  expect(AgentSignInRequestSchema.safeParse(state.started[0]).success).toBe(true);
  expect(JSON.parse(`{${link.trim().replace('\n', ',')}}`)).toEqual({
    userCode: 'BCDF-GHJL',
    verificationUriComplete: `${origin}/connect/agent?code=BCDF-GHJL`,
  });

  state.polls = ['authorization_pending', 'slow_down', 'down', 'ok'];
  expect(await run(wait!)).toContain('Kim');
  expect(sleeps()).toEqual([5, 5, 10, 10]);
  expect(state.requests.at(-1)!.line).toBe('GET /api/v1/me/agent');

  expect(state.secrets).toHaveLength(2);
  for (const secret of state.secrets) expect(shown.join('')).not.toContain(secret);
  expect(kept().length).toBeGreaterThan(0);
  for (const { path, mode } of kept()) expect(mode, path).toBe(0o600);
});

it.each(['access_denied', 'expired_token'] as const)('stops and says so on %s', async (answer) => {
  const { run, state } = await agent();
  await run(start!);
  state.polls = [answer];
  expect(await run(wait!)).toContain(answer);
  expect(state.requests.at(-1)!.line).toBe('POST /api/v1/agents/token');
});
