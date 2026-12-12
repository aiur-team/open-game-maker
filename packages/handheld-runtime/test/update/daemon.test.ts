import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env as testEnv } from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { startFakeHandheldApi, type FakeApi, type Fault } from '../../../gm-verify/src/handheld/fake-api.js';

const pkg = fileURLToPath(new URL('../../pkg/miyoo/', import.meta.url));
const fileBytes = Buffer.from(Array.from({ length: 4096 }, (_, index) => index % 251));
const token = 'ogd1.dev_01JF0000000000000000000000.test-token';
const libraryPath = '/devices/me/library?target=miyoo-mini&runtime=0.3.0';
const runtimePath = '/devices/me/files/runtime/0.4.0';

let scratch: string;
let root: string;
let net: string;
let api: FakeApi;
let daemon: ChildProcess;
let sequence: number;

async function setup(faults: Fault[] = [], tls = false, trailingSlashes = '') {
  scratch = await mkdtemp(join(tmpdir(), 'hx25-daemon-'));
  root = join(scratch, 'OGM');
  net = join(scratch, 'run', 'net');
  sequence = 0;
  await Promise.all([mkdir(net, { recursive: true }), mkdir(join(root, 'cache'), { recursive: true })]);
  const path = join(scratch, 'runtime.ogmpak');
  await writeFile(path, fileBytes);
  let certificate: { key: Buffer; cert: Buffer } | undefined;
  if (tls) {
    await promisify(execFile)(
      'openssl',
      [
        'req',
        '-x509',
        '-nodes',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:P-256',
        '-subj',
        '/CN=127.0.0.1',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-days',
        '1',
        '-keyout',
        'key.pem',
        '-out',
        'cert.pem',
      ],
      { cwd: scratch },
    );
    const [key, cert] = await Promise.all([readFile(join(scratch, 'key.pem')), readFile(join(scratch, 'cert.pem'))]);
    certificate = { key, cert };
  }
  api = await startFakeHandheldApi({
    deviceTokens: [token],
    faults,
    library: { games: [], runtime: { path, version: '0.4.0' } },
    tls: certificate,
  });
  await Promise.all([
    writeFile(join(net, 'auth.origin'), api.url + '\n', { mode: 0o600 }),
    writeFile(join(net, 'auth.hdr'), `Authorization: Bearer ${token}\n`, { mode: 0o600 }),
  ]);
  startDaemon(tls ? join(scratch, 'cert.pem') : undefined, trailingSlashes);
}

function startDaemon(ca?: string, trailingSlashes = '', curl?: string) {
  daemon = spawn('sh', [join(pkg, 'update.sh'), 'daemon', String(process.pid)], {
    stdio: 'ignore',
    env: {
      ...testEnv,
      OGM_ALLOW_HTTP: '1',
      OGM_ROOT: root + trailingSlashes,
      OGM_RUN: join(scratch, 'run') + trailingSlashes,
      OGM_RUNTIME: scratch,
      OGM_CA_FILE: ca ?? join(pkg, 'cacert.pem'),
      ...(curl !== undefined && { OGM_CURL: curl, OGM_CURL_WRAPPER: '' }),
    },
  });
}

async function stopDaemon() {
  if (daemon && daemon.exitCode === null && daemon.signalCode === null) {
    const exit = once(daemon, 'exit');
    daemon.kill();
    await exit;
  }
}

afterEach(async () => {
  await stopDaemon();
  await api?.close();
  if (scratch) await rm(scratch, { force: true, recursive: true });
});

async function queueRequest(path: string, fields: Record<string, string | number>) {
  const id = String(++sequence).padStart(12, '0');
  const base = join(net, id);
  const out = join(root, 'cache', 'result');
  const request = { op: 'get', url: api.apiBase + path, out, auth: 1, apiBase: api.apiBase, maxtime: 2, ...fields };
  await writeFile(
    `${base}.tmp`,
    Object.entries(request)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
  );
  await rename(`${base}.tmp`, `${base}.req`);
  return base;
}

async function request(path: string, fields: Record<string, string | number> = {}, timeout = 5_000) {
  const base = await queueRequest(path, fields);
  let result: string | undefined;
  await expect
    .poll(
      async () => {
        result = await readFile(`${base}.res`, 'utf8').catch((error) => {
          if (error.code === 'ENOENT') return undefined;
          throw error;
        });
        return result;
      },
      { interval: 25, timeout },
    )
    .toBeDefined();
  return Object.fromEntries(
    result!
      .trimEnd()
      .split('\n')
      .map((line) => line.split('=')),
  );
}

const curlAvailable =
  spawnSync(testEnv.OGM_CURL ?? 'curl', ['--version'], { stdio: 'ignore' }).status === 0 ||
  Boolean(testEnv.OGM_CURL_WRAPPER);
const opensslAvailable = spawnSync('openssl', ['version'], { stdio: 'ignore' }).status === 0;

describe.skipIf(!curlAvailable)('Miyoo request daemon (requires curl)', () => {
  it('accepts normalized request paths when configured roots have trailing slashes', async () => {
    await setup([], false, '///');
    expect(await request(runtimePath)).toMatchObject({ status: 'done', http: '200' });
    expect(await readFile(join(root, 'cache', 'result'))).toEqual(fileBytes);
    const out = join(net, 'result');
    expect(await request(runtimePath, { out })).toMatchObject({ status: 'done', http: '200' });
    expect(await readFile(out)).toEqual(fileBytes);
  });

  it('runs the bundled curl after a card copy strips its executable bit', async () => {
    await setup();
    await stopDaemon();
    const bin = join(scratch, 'bin');
    await mkdir(bin);
    await writeFile(
      join(bin, 'curl'),
      `#!/bin/sh
set -eu
[ "$2" != --version ] || exit 0
while [ "$1" != --output ]; do shift; done
printf 'bundled curl' > "$2"
printf '200'
`,
      { mode: 0o644 },
    );
    startDaemon(undefined, '', '');

    expect(await request(runtimePath)).toMatchObject({ status: 'done', http: '200', bytes: '12' });
    expect(await readFile(join(root, 'cache', 'result'), 'utf8')).toBe('bundled curl');
  });

  it('reports an invalid pak format as a checksum error', async () => {
    await setup();
    const bin = join(scratch, 'bin');
    const input = join(root, 'cache', 'invalid.ogmpak');
    await mkdir(bin);
    await writeFile(join(bin, 'ogmrt'), '#!/bin/sh\nexit 2\n', { mode: 0o755 });
    await writeFile(input, 'invalid pak');

    expect(await request('', { op: 'unpak', in: input })).toMatchObject({ status: 'error', code: 'checksum' });
  });

  it('retries a 500 response and distinguishes 404 and persistent 500', async () => {
    await setup([{ route: 'library', kind: '500', times: 2 }]);
    expect(await request(libraryPath, {}, 9_000)).toMatchObject({ status: 'done', http: '200' });
    expect(api.log().map(({ status }) => status)).toEqual([500, 500, 200]);
    api.setFaults([{ route: 'library', kind: '404' }]);
    expect(await request(libraryPath)).toMatchObject({ status: 'error', http: '404', code: 'notfound' });
    api.setFaults([{ route: 'library', kind: '500' }]);
    expect(await request(libraryPath, {}, 9_000)).toMatchObject({ status: 'error', http: '500', code: 'server' });
  }, 21_000);

  it('resumes interrupted downloads across daemon restarts and clears a completed partial', async () => {
    await setup([{ route: 'download', kind: 'truncate', times: 1, afterBytes: 1024 }]);
    const part = join(root, 'cache', 'result.part');
    const pending = request(runtimePath, { resume: 1 }).catch(() => undefined);
    await expect.poll(async () => (await readFile(part).catch(() => null))?.length).toBe(1024);
    await expect(readFile(join(net, 'heartbeat'), 'utf8')).resolves.toBe('');
    await stopDaemon();
    await expect(readFile(join(net, 'heartbeat'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    // A fresh Player submits the same content-addressed download. Keep the partial.
    await rm(join(net, '000000000001.req'));
    await pending;
    startDaemon();
    expect(await request(runtimePath, { resume: 1 })).toMatchObject({ status: 'done', http: '206', bytes: '4096' });
    expect(await readFile(join(root, 'cache', 'result'))).toEqual(fileBytes);
    expect(api.log().map(({ range }) => range)).toEqual([null, 'bytes=1024-']);
    await writeFile(part, fileBytes);
    expect(await request(runtimePath, { resume: 1 })).toMatchObject({ status: 'done', http: '200' });
    expect(
      api
        .log()
        .slice(-2)
        .map(({ status }) => status),
    ).toEqual([416, 200]);
  }, 12_000);

  it('stops an active transfer before the daemon exits', async () => {
    await setup();
    await stopDaemon();
    const curl = join(scratch, 'curl');
    const pidFile = join(net, 'curl.pid');
    await writeFile(
      curl,
      `#!/bin/sh
[ "$2" != --version ] || exit 0
printf '%s\\n' "$$" > "$OGM_RUN/net/curl.pid"
exec sleep 30
`,
      { mode: 0o755 },
    );
    startDaemon(undefined, '', curl);
    let pid = 0;
    try {
      await queueRequest(runtimePath, { resume: 1 });
      await expect
        .poll(
          async () => {
            pid = Number(await readFile(pidFile, 'utf8').catch(() => ''));
            return pid;
          },
          { timeout: 3_000 },
        )
        .toBeGreaterThan(0);
      await stopDaemon();
      expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
    } finally {
      if (pid > 0) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // The worker normally has already exited.
        }
      }
    }
  });

  it('blocks foreign auth and retries a slow library request while the caller stays responsive', async () => {
    await setup([{ route: 'library', kind: 'slow', ms: 1_500 }]);
    expect(await request(libraryPath, { apiBase: 'https://other.example' })).toMatchObject({
      status: 'error',
      code: 'auth',
    });
    expect(api.log()).toEqual([]);
    const slow = request(libraryPath, { maxtime: 1 }, 22_000);
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 20);
    try {
      expect(await slow).toMatchObject({ status: 'error', curl: '28', code: 'timeout' });
      expect(ticks).toBeGreaterThan(30);
      expect(api.log().map(({ fault }) => fault)).toEqual(Array<string>(5).fill('slow'));
    } finally {
      clearInterval(timer);
    }
  }, 24_000);

  it.skipIf(!opensslAvailable)('uses the supplied CA for HTTPS (requires OpenSSL CLI)', async () => {
    await setup([], true);
    expect(await request(libraryPath)).toMatchObject({ status: 'done', http: '200' });
    await stopDaemon();
    startDaemon();
    expect(await request(libraryPath)).toMatchObject({ status: 'error', code: 'tls' });
  });
});
