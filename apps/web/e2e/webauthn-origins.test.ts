// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

const tool = fileURLToPath(new URL('../tools/webauthn-origins.mjs', import.meta.url));
const scratch: string[] = [];

async function run(webEnv: string) {
  const env = await mkdtemp(join(tmpdir(), 'ogm-webauthn-env-'));
  const payload = await mkdtemp(join(tmpdir(), 'ogm-webauthn-payload-'));
  scratch.push(env, payload);
  await writeFile(join(env, 'web.env'), webEnv);
  const result = spawnSync(process.execPath, [tool, payload], {
    env: { OGM_ENV_DIR: env },
    encoding: 'utf8',
  });
  return { ...result, file: join(payload, '.well-known', 'webauthn') };
}

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

describe('WebAuthn related origins in the app deploy', () => {
  it('lists the configured preview origin', async () => {
    const { status, file } = await run('OGM_WEB_PREVIEW_ORIGIN="https://preview.test.example:8444/"\n');
    expect(status).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ origins: ['https://preview.test.example:8444'] });
  });

  it('keeps passkeys off the Cloudflare Tunnel preview, which signs in by email only', async () => {
    const { status, file } = await run(
      'OGM_WEB_PREVIEW_ORIGIN=https://preview.test.example:8444\nOGM_WEB_PREVIEW_TUNNEL_ORIGIN=https://preview.example.test\n',
    );
    expect(status).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ origins: ['https://preview.test.example:8444'] });
  });

  it('writes nothing without a preview and refuses a value that is not a bare https origin', async () => {
    const none = await run('');
    expect(none.status).toBe(0);
    expect(existsSync(none.file)).toBe(false);
    const bad = await run('OGM_WEB_PREVIEW_ORIGIN=http://preview.test.example\n');
    expect(bad.status).toBe(1);
    expect(existsSync(bad.file)).toBe(false);
  });

  it('is written by deploy.sh and served as JSON', () => {
    const deploy = readFileSync(resolve(process.cwd(), 'tools/deploy.sh'), 'utf8');
    expect(deploy).toContain('node "$ROOT/apps/web/tools/webauthn-origins.mjs" "$DEPLOY_DIR"');
    const headers = readFileSync(resolve(process.cwd(), 'public/_headers'), 'utf8');
    expect(headers).toContain('/.well-known/webauthn\n  Content-Type: application/json\n');
  });
});
