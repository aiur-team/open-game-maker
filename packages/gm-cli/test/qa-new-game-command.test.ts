import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { newGameQaConfig, verifyNewGameQaTarget } from '../src/qa-new-game-preflight.js';
import { gm, tempDir } from './helpers.js';

const API = {
  OGM_APP_ORIGIN: 'https://app.example.test',
  OGM_API_PORT: '4300',
  OGM_INTERNAL_TOKEN: 'secret',
  OGM_INSTANCE_REPO: 'example/games',
};
const QA = {
  OGM_QA_SESSION_COOKIE_NAME: 'session',
  OGM_QA_SESSION_COOKIE: 'value',
  OGM_QA_SESSION_EXPIRES: '2099-01-01T00:00:00Z',
};
const PREVIEW = 'https://preview.example.test';
const SHA = 'a'.repeat(40);
const LOOPBACK = 'http://127.0.0.1:4300';
const envText = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([key, value]) => `${key}=${value}\n`)
    .join('');

describe('gm qa new-game-e2e', () => {
  it('fails before launching when credentials are missing or the internal API is not loopback', async () => {
    const home = tempDir();
    try {
      const env = join(home, '.config', 'ogm', 'env');
      mkdirSync(env, { recursive: true });
      writeFileSync(join(env, 'api.env'), envText({ ...API, OGM_INSTANCE_REPO: '' }));
      const unconfigured = await gm(['qa', 'new-game-e2e', '--preflight'], { home });
      expect(unconfigured.err.join(' ')).toContain('set OGM_INSTANCE_REPO in api.env');
      expect(unconfigured.out.at(-1)).toBe('exit=1 qa-new-game-preflight');
      writeFileSync(join(env, 'api.env'), envText(API));
      const missing = await gm(['qa', 'new-game-e2e'], { home });
      expect(missing.code).toBe(1);
      expect(missing.err.join(' ')).toContain('QA maker session is missing; run ops/bin/ogm-qa-session');
      expect(missing.out.at(-1)).toBe('exit=1 qa-new-game-e2e');
      writeFileSync(join(env, 'qa.env'), envText(QA));
      writeFileSync(join(env, 'api.env'), envText(API));
      const unexpected = await gm(['qa', 'new-game-e2e', '--origin', PREVIEW], { home });
      expect(unexpected.err.join(' ')).toContain('--origin must match the configured QA app origin');
      const publicApp = await gm(['qa', 'new-game-e2e', '--origin', 'https://makeopen.games'], {
        home,
        env: { OGM_QA_ALLOW_PUBLIC: '1' },
      });
      expect(publicApp.err.join(' ')).toContain('QA refuses the public app');
      const unsafe = await gm(['qa', 'new-game-e2e', '--api', 'https://other.example.test'], { home });
      expect(unsafe.code).toBe(1);
      expect(unsafe.err.join(' ')).toContain('loopback');
      expect(unsafe.out.at(-1)).toBe('exit=1 qa-new-game-e2e');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  it('checks the served SHA and verifies the session against the fixed maker before checking repository access', async () => {
    const config = newGameQaConfig(API, QA, PREVIEW, LOOPBACK);
    const account = {
      user: { id: 'qa-maker', email: 'qa-health-maker@app.example.test' },
      capability: 'creator',
      platformRole: 'none',
    };
    let loopbackAccount = account;
    const preview = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      if (String(url).endsWith('ogm-build.json')) return Response.json({ sha: SHA });
      return Response.json(String(url).startsWith(LOOPBACK) ? loopbackAccount : account);
    });
    const gitHub = vi.fn(async () => ({ full_name: 'example/games', private: true, permissions: { push: true } }));
    const api = {
      games: vi.fn(async () => ({ games: [], instanceRepo: 'EXAMPLE/GAMES', plannerChildrenParked: true })),
    };
    const check = (sha: string) =>
      verifyNewGameQaTarget(config, { origin: PREVIEW, api: LOOPBACK }, sha, api, gitHub, preview);

    await expect(check('b'.repeat(12))).rejects.toThrow('preview is serving');
    expect(api.games).not.toHaveBeenCalled();
    await expect(check(SHA.slice(0, 12))).resolves.toBe(SHA);
    expect(preview).toHaveBeenCalledWith(
      `${PREVIEW}/api/v1/me`,
      expect.objectContaining({ headers: { cookie: 'session=value' }, redirect: 'error' }),
    );
    expect(gitHub).toHaveBeenCalledWith('GET', '/repos/example/games');
    api.games.mockResolvedValueOnce({ games: [], instanceRepo: 'EXAMPLE/GAMES', plannerChildrenParked: false });
    await expect(check(SHA)).rejects.toThrow('does not yet support parked New Game plans');
    gitHub.mockClear();
    account.user.email = 'someone-else@app.example.test';
    await expect(check(SHA)).rejects.toThrow('preview session is not the fixed QA maker');
    expect(gitHub).not.toHaveBeenCalled();
    account.user.email = 'qa-health-maker@app.example.test';
    loopbackAccount = { ...account, user: { ...account.user, id: 'another-maker' } };
    await expect(check(SHA)).rejects.toThrow('do not share the fixed QA maker session');
    expect(gitHub).not.toHaveBeenCalled();
    loopbackAccount = account;
    gitHub.mockResolvedValueOnce({ full_name: 'example/games', private: false, permissions: { push: true } });
    await expect(check(SHA)).rejects.toThrow('private instance repository');
    gitHub.mockResolvedValueOnce({ full_name: 'example/games', private: true, permissions: { push: false } });
    await expect(check(SHA)).rejects.toThrow('private instance repository');
  });
});
