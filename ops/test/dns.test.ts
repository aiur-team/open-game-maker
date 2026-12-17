import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../bin/ogm-dns', import.meta.url));
const TOKEN = 'cf-fixture-token-do-not-print';
const ZONE_ID = 'zone-1';

type Row = {
  id: string;
  type: string;
  name: string;
  content: string;
  ttl: number;
  proxied: boolean;
  priority?: number;
};
const seed = (): Row[] => [
  { id: 'r1', type: 'A', name: 'makeopen.games', content: '75.2.60.5', ttl: 1799, proxied: false },
  { id: 'r2', type: 'CNAME', name: 'weaver.makeopen.games', content: 'ogm2000.netlify.app', ttl: 1799, proxied: false },
  {
    id: 'r3',
    type: 'MX',
    name: 'makeopen.games',
    content: 'eforward1.registrar-servers.com',
    ttl: 1800,
    proxied: false,
    priority: 10,
  },
  {
    id: 'r4',
    type: 'TXT',
    name: 'makeopen.games',
    content: '"v=spf1 include:spf.efwd.registrar-servers.com ~all"',
    ttl: 1800,
    proxied: false,
  },
  { id: 'r5', type: 'TXT', name: '_dmarc.makeopen.games', content: '"v=DMARC1; p=none;"', ttl: 1799, proxied: false },
  { id: 'r6', type: 'CNAME', name: 'preview.makeopen.games', content: 'old.cfargotunnel.com', ttl: 1, proxied: true },
  { id: 'r7', type: 'CNAME', name: 'send.makeopen.games', content: 'send.forge.rmta.net', ttl: 1799, proxied: false },
];

let rows: Row[] = seed();
let writes: { method: string; path: string; body: unknown }[] = [];
let unauthorized = 0;
let failWrites = false;
let server: Server;
let api = '';
let dir = '';

before(async () => {
  server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const send = (status: number, body: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      unauthorized++;
      return send(403, { success: false, errors: [{ code: 9109, message: 'Invalid access token' }] });
    }
    const url = new URL(req.url ?? '/', 'http://x');
    const base = `/client/v4/zones/${ZONE_ID}/dns_records`;
    if (req.method === 'GET' && url.pathname === '/client/v4/zones') {
      const name = url.searchParams.get('name');
      return send(200, { success: true, result: name === 'makeopen.games' ? [{ id: ZONE_ID, name }] : [] });
    }
    if (req.method === 'GET' && url.pathname === base) {
      // Two pages of four, so a client that reads only page 1 misses records.
      const page = Number(url.searchParams.get('page'));
      const slice = rows.slice((page - 1) * 4, page * 4);
      return send(200, { success: true, result: slice, result_info: { total_pages: Math.ceil(rows.length / 4) } });
    }
    const body = raw ? JSON.parse(raw) : undefined;
    writes.push({ method: req.method!, path: url.pathname, body });
    if (failWrites) return send(500, { success: false, errors: [{ code: 10000, message: 'upstream broke' }] });
    if (req.method === 'POST' && url.pathname === base) return send(200, { success: true, result: { id: 'new' } });
    const id = url.pathname.slice(base.length + 1);
    if (!rows.some((r) => r.id === id))
      return send(404, { success: false, errors: [{ code: 81044, message: 'not found' }] });
    if (req.method === 'PUT') return send(200, { success: true, result: { id } });
    if (req.method === 'DELETE') return send(200, { success: true, result: { id } });
    send(405, { success: false });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  api = `http://127.0.0.1:${address.port}`;
});

after(() => server.close());

beforeEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), 'ogm-dns-test-'));
  writeFileSync(join(dir, 'token'), `${TOKEN}\n`, { mode: 0o600 });
  rows = seed();
  writes = [];
  unauthorized = 0;
  failWrites = false;
});

function run(args: string[], extra: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  const flags = ['--test-endpoint', api, '--token', join(dir, 'token'), '--audit', join(dir, 'audit.log')];
  const childEnv = { ...process.env, HS_ATTENTION: join(dir, 'attention'), ...extra };
  return new Promise((resolve, reject) => {
    const child = spawn(script, [...args, ...flags], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', reject);
    child.on('close', (code) => {
      // The token must never reach the terminal, whatever happened.
      assert.ok(!out.includes(TOKEN), `token printed:\n${out}`);
      resolve({ code, out });
    });
  });
}

function changes(...list: unknown[]): string {
  const path = join(dir, 'change.json');
  writeFileSync(path, JSON.stringify({ zone: 'makeopen.games', changes: list }));
  return path;
}

const audit = () => (existsSync(join(dir, 'audit.log')) ? readFileSync(join(dir, 'audit.log'), 'utf8') : '');

test('without a token it exits 2 with where to put one', async () => {
  rmSync(join(dir, 'token'));
  const result = await run(['list']);
  assert.equal(result.code, 2);
  assert.match(result.out, /no Cloudflare DNS token at .*token\. Kevin creates a token limited to Zone\.DNS:Edit/);
});

test('refuses a token file other users can read', async () => {
  chmodSync(join(dir, 'token'), 0o644);
  const result = await run(['list']);
  assert.equal(result.code, 2);
  assert.match(result.out, /must be mode 0600/);
});

test('list prints every record across pages', async () => {
  const result = await run(['list']);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /^A makeopen\.games 75\.2\.60\.5 \(ttl 1799\)$/m);
  // Record 7 is on page 2.
  assert.match(result.out, /^CNAME send\.makeopen\.games send\.forge\.rmta\.net/m);
  assert.equal(result.out.trim().split('\n').length, 7);
});

test('plan shows the diff and writes nothing', async () => {
  const file = changes(
    { action: 'set', type: 'CNAME', name: 'preview', content: 'new.cfargotunnel.com' },
    { action: 'add', type: 'CNAME', name: 'games-staging', content: 'new.cfargotunnel.com', proxied: true },
    { action: 'set', type: 'CNAME', name: 'weaver', content: 'ogm2000.netlify.app.' },
  );
  const result = await run(['plan', file]);
  assert.equal(result.code, 0, result.out);
  assert.match(
    result.out,
    /^~ update CNAME preview\.makeopen\.games old\.cfargotunnel\.com \(ttl auto, proxied\) -> new\.cfargotunnel\.com \(ttl auto, proxied\)$/m,
  );
  assert.match(
    result.out,
    /^\+ create CNAME games-staging\.makeopen\.games - -> new\.cfargotunnel\.com \(ttl auto, proxied\)$/m,
  );
  assert.match(result.out, /^= unchanged CNAME weaver\.makeopen\.games/m);
  assert.deepEqual(writes, []);
  assert.equal(audit(), '');
});

test('apply writes create, update and delete with an audit line and HS_ATTENTION each', async () => {
  rows.push({
    id: 'r8',
    type: 'CNAME',
    name: 'www.makeopen.games',
    content: 'ogm2000.netlify.app',
    ttl: 300,
    proxied: false,
  });
  const file = changes(
    { action: 'set', type: 'CNAME', name: 'preview.makeopen.games', content: 'new.cfargotunnel.com' },
    { action: 'add', type: 'CNAME', name: 'games-staging', content: 'g.cfargotunnel.com', ttl: 300 },
    { action: 'delete', type: 'CNAME', name: 'www' },
  );
  const result = await run(['apply', file]);
  assert.equal(result.code, 0, result.out);
  const base = `/client/v4/zones/${ZONE_ID}/dns_records`;
  assert.deepEqual(writes, [
    {
      method: 'PUT',
      path: `${base}/r6`,
      body: { type: 'CNAME', name: 'preview.makeopen.games', content: 'new.cfargotunnel.com', ttl: 1, proxied: true },
    },
    {
      method: 'POST',
      path: base,
      body: {
        type: 'CNAME',
        name: 'games-staging.makeopen.games',
        content: 'g.cfargotunnel.com',
        ttl: 300,
        proxied: false,
      },
    },
    { method: 'DELETE', path: `${base}/r8`, body: undefined },
  ]);
  const lines = audit()
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  assert.deepEqual(
    { op: lines[0].op, before: lines[0].before.content, after: lines[0].after.content },
    { op: 'update', before: 'old.cfargotunnel.com', after: 'new.cfargotunnel.com' },
  );
  assert.equal(lines[2].op, 'delete');
  assert.equal(lines[2].after, null);
  assert.match(
    result.out,
    /^HS_ATTENTION dns: update CNAME preview\.makeopen\.games: old\.cfargotunnel\.com .* -> new\.cfargotunnel\.com/m,
  );
  const attention = readFileSync(join(dir, 'attention'), 'utf8').trim().split('\n');
  assert.equal(attention.length, 3);
  assert.match(attention[2], /^- \d\d:\d\dZ HS_ATTENTION dns: delete CNAME www\.makeopen\.games/);
  assert.ok(!audit().includes(TOKEN));
});

test('a name off the allowlist refuses the whole file and writes nothing', async () => {
  const file = changes(
    { action: 'set', type: 'CNAME', name: 'preview', content: 'new.cfargotunnel.com' },
    { action: 'delete', type: 'CNAME', name: 'send' },
  );
  const result = await run(['apply', file]);
  assert.equal(result.code, 1);
  assert.match(
    result.out,
    /^! refused CNAME send\.makeopen\.games: send\.makeopen\.games is not on the makeopen\.games allowlist$/m,
  );
  assert.deepEqual(writes, []);
  assert.equal(audit(), '');
});

test('a zone outside the policy is refused', async () => {
  const path = join(dir, 'change.json');
  writeFileSync(path, JSON.stringify({ zone: 'example.com', changes: [{ action: 'delete', type: 'A', name: '@' }] }));
  const result = await run(['apply', path]);
  assert.equal(result.code, 2);
  assert.match(result.out, /zone example\.com is not in the policy/);
  assert.deepEqual(writes, []);
});

for (const [label, change, reason] of [
  ['apex', { action: 'set', type: 'A', name: '@', content: '1.2.3.4' }, 'apex'],
  ['weaver', { action: 'set', type: 'CNAME', name: 'weaver', content: 'app.example.net' }, 'weaver'],
  ['MX', { action: 'add', type: 'MX', name: '@', content: 'route1.mx.cloudflare.net', priority: 5 }, 'MX'],
  [
    'SPF',
    { action: 'delete', type: 'TXT', name: '@', content: 'v=spf1 include:spf.efwd.registrar-servers.com ~all' },
    'SPF',
  ],
  ['DMARC', { action: 'set', type: 'TXT', name: '_dmarc', content: 'v=DMARC1; p=quarantine;' }, 'DMARC'],
] as const) {
  test(`${label} needs --confirm`, async () => {
    const file = changes(change);
    const refused = await run(['apply', file]);
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, new RegExp(`\\[needs --confirm: [^\\]]*${reason}`));
    assert.match(refused.out, /rerun with --confirm only if Kevin asked for it/);
    assert.deepEqual(writes, []);
    assert.equal(audit(), '');

    const confirmed = await run(['apply', file, '--confirm']);
    assert.equal(confirmed.code, 0, confirmed.out);
    assert.equal(writes.length, 1);
    assert.ok(JSON.parse(audit()).confirmed.includes(reason));
  });
}

test('a failed write is still audited and stops the run', async () => {
  failWrites = true;
  const file = changes(
    { action: 'delete', type: 'CNAME', name: 'preview' },
    { action: 'add', type: 'CNAME', name: 'games-staging', content: 'g.cfargotunnel.com' },
  );
  const result = await run(['apply', file]);
  assert.equal(result.code, 1, result.out);
  const lines = audit()
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.match(lines[0].error, /HTTP 500: 10000 upstream broke/);
  assert.match(result.out, /HS_ATTENTION dns: FAILED delete CNAME preview\.makeopen\.games/);
  assert.equal(writes.length, 1);
});

test('the test endpoint must be loopback', async () => {
  const result = await new Promise<{ code: number | null; out: string }>((resolve) => {
    const child = spawn(script, ['list', '--test-endpoint', 'http://example.com', '--token', join(dir, 'token')]);
    let out = '';
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out }));
  });
  assert.equal(result.code, 2);
  assert.match(result.out, /loopback/);
  assert.equal(unauthorized, 0);
});
