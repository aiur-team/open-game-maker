// ogm-access (#3315): the preview lets in only the listed addresses, the staging games host bypasses Access (Safari
// drops Access cookies in sandboxed game frames), nothing is written without --apply, and a re-run updates in place.
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../bin/ogm-access', import.meta.url));
const account = 'a'.repeat(32);

function setup(allow = 'kim@example.test\n# family\nAlex@Example.test\nkim@example.test\n') {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-access-test-'));
  mkdirSync(join(dir, 'env'));
  mkdirSync(join(dir, 'cf'));
  writeFileSync(
    join(dir, 'env', 'web.env'),
    'OGM_SECRET=never-print-me\nOGM_WEB_PREVIEW_TUNNEL_ORIGIN=https://preview.example.test\n',
  );
  writeFileSync(join(dir, 'env', 'games.env'), 'OGM_GAMES_STAGING_ORIGIN="https://games-staging.example.test"\n');
  writeFileSync(join(dir, 'cf', 'access-allow.txt'), allow);
  return dir;
}

function run(dir: string, args: string[] = [], api?: string): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, OGM_ENV_DIR: join(dir, 'env'), OGM_CLOUDFLARE_DIR: join(dir, 'cf') };
    if (api) env.OGM_CLOUDFLARE_API = api;
    else delete env.OGM_CLOUDFLARE_API;
    const child = spawn(script, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
  });
}

test('the dry run prints the allow list for the preview and a bypass for the staging games host', async () => {
  const dir = setup();
  try {
    const { code, output } = await run(dir);
    assert.equal(code, 0, output);
    const apps = JSON.parse(output.slice(output.indexOf('['))) as {
      domain: string;
      policy: { decision: string; include: unknown[] };
    }[];
    assert.deepEqual(
      apps.map(({ domain, policy }) => [domain, policy.decision, policy.include]),
      [
        [
          'preview.example.test',
          'allow',
          [{ email: { email: 'kim@example.test' } }, { email: { email: 'alex@example.test' } }],
        ],
        ['games-staging.example.test', 'bypass', [{ everyone: {} }]],
      ],
    );
    assert.doesNotMatch(output, /never-print-me/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refuses an empty allow list and a hostname that is not the preview', async () => {
  const empty = setup('# nobody yet\n');
  const wrong = setup();
  writeFileSync(join(wrong, 'env', 'web.env'), 'OGM_WEB_PREVIEW_TUNNEL_ORIGIN=https://app.example.test\n');
  try {
    const none = await run(empty);
    assert.equal(none.code, 1);
    assert.match(none.output, /lists no addresses/u);
    const app = await run(wrong);
    assert.equal(app.code, 1);
    assert.match(app.output, /OGM_WEB_PREVIEW_TUNNEL_ORIGIN in web\.env/u);
  } finally {
    rmSync(empty, { recursive: true, force: true });
    rmSync(wrong, { recursive: true, force: true });
  }
});

test('refuses a malformed address and reports a Cloudflare error without the account id', async () => {
  const bad = setup('kim@example.test\nnot-an-address\n');
  const dir = setup();
  writeFileSync(join(dir, 'cf', 'account-id'), `${account}\n`);
  writeFileSync(join(dir, 'cf', 'api.token'), 'secret-api-token\n');
  const server = createServer((_req, res) =>
    res
      .writeHead(403, { 'content-type': 'application/json' })
      .end(JSON.stringify({ success: false, errors: [{ message: 'Authentication error' }] })),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const malformed = await run(bad);
    assert.equal(malformed.code, 1);
    assert.match(malformed.output, /not an email address/u);
    const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/client/v4`;
    const denied = await run(dir, ['--apply'], api);
    assert.equal(denied.code, 1);
    assert.match(denied.output, /GET \/accounts\/<account>\/access\/policies\?per_page=1000 failed/u);
    assert.doesNotMatch(denied.output, new RegExp(account, 'u'));
  } finally {
    server.close();
    rmSync(bad, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--apply creates the policies and apps once, then updates them in place', async () => {
  const dir = setup();
  writeFileSync(join(dir, 'cf', 'account-id'), `${account}\n`);
  writeFileSync(join(dir, 'cf', 'api.token'), 'secret-api-token\n');
  const stored: Record<string, { id: string; name?: string; domain?: string }[]> = { policies: [], apps: [] };
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    assert.equal(req.headers.authorization, 'Bearer secret-api-token');
    const match = /^\/client\/v4\/accounts\/([0-9a-f]+)\/access\/(policies|apps)(?:\/([^/?]+))?/u.exec(req.url ?? '');
    assert.ok(match && match[1] === account, req.url);
    const kind = match[2]!;
    calls.push(`${req.method} ${kind}${match[3] ? '/id' : ''}`);
    let result: unknown = stored[kind];
    if (req.method !== 'GET') {
      const body = JSON.parse(raw) as { name?: string; domain?: string; policies?: { id: string }[] };
      if (kind === 'apps') assert.ok(body.policies?.[0]?.id.startsWith('policy-'));
      const id = match[3] ?? `${kind === 'apps' ? 'app' : 'policy'}-${stored[kind]!.length + 1}`;
      stored[kind] = [...stored[kind]!.filter((item) => item.id !== id), { ...body, id }];
      result = { ...body, id };
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true, result }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/client/v4`;
  try {
    const first = await run(dir, ['--apply'], api);
    assert.equal(first.code, 0, first.output);
    assert.match(first.output, /applied: preview\.example\.test \(allow\)/u);
    assert.match(first.output, /applied: games-staging\.example\.test \(bypass\)/u);
    assert.doesNotMatch(first.output, /secret-api-token/u);
    const created = calls.splice(0);
    assert.equal(created.filter((call) => call.startsWith('POST')).length, 4);
    const second = await run(dir, ['--apply'], api);
    assert.equal(second.code, 0, second.output);
    assert.deepEqual(
      calls.filter((call) => !call.startsWith('GET')),
      ['PUT policies/id', 'PUT apps/id', 'PUT policies/id', 'PUT apps/id'],
    );
    assert.equal(stored.apps!.length, 2);
    assert.equal(stored.policies!.length, 2);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
