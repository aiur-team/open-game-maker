import { createHash } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, gunzipSync } from 'node:zlib';
import { mkdtemp, mkdir, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { main } from '../src/index.js';
import { markComplete } from '../src/layout.js';
import { createApp } from '../src/server.js';
import { createAuthorizationLogger } from '../src/auth-diagnostics.js';
import { createArtifactProof } from '../src/artifact-proof.js';
import { PREVIEW_BOOTSTRAP, PREVIEW_BOOTSTRAP_FILE } from '../src/preview-bootstrap.js';

describe('games-host server', () => {
  const blobSha = 'a'.repeat(64);
  let root: string;
  let build: string;
  let workerScript: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ogm-games-server-'));
    build = join(root, 'demo', 'b1');
    await mkdir(join(build, 'assets'), { recursive: true });
    await writeFile(join(build, 'index.html'), '<h1>demo</h1>');
    await writeFile(join(build, 'game.js'), 'globalThis.demo = "compress me";\n'.repeat(20));
    await writeFile(join(build, 'assets', 'x.webp'), 'webp');
    await writeFile(join(build, 'assets', 'payload.bin'), 'opaque');
    await mkdir(join(root, '_a'));
    await writeFile(join(root, '_a', `${blobSha}.webp`), 'shared-webp');
    workerScript = join(root, 'game-cache.js');
    await writeFile(workerScript, 'self.addEventListener("fetch", () => undefined);\n');
    await markComplete(build);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function app() {
    return createApp({
      root,
      appOrigin: 'https://makeopen.games',
      version: '0123456789abcdef0123456789abcdef01234567',
      uptimeSec: () => 12.9,
      workerScript,
      authorize: async () => true,
    });
  }

  it('isolates opted-in game documents while preserving the draft sandbox', async () => {
    const host = app();
    for (const path of ['/g/demo/b1/index.html', `/d/demo/b1/${'a'.repeat(43)}/index.html`]) {
      const regular = await host.request(path);
      const isolated = await host.request(`${path}?wasmThreads=1`);
      expect(isolated.status).toBe(200);
      expect(regular.headers.has('cross-origin-embedder-policy')).toBe(false);
      expect(isolated.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
      expect(isolated.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
      expect(isolated.headers.get('content-security-policy')).toBe(regular.headers.get('content-security-policy'));
    }
    const script = await host.request('/g/demo/b1/game.js?wasmThreads=1');
    expect(script.headers.has('cross-origin-embedder-policy')).toBe(false);
    const workerHeaders = { 'Sec-Fetch-Dest': 'worker' };
    const ordinaryWorker = await host.request('/g/demo/b1/game.js', { headers: workerHeaders });
    expect(ordinaryWorker.headers.has('cross-origin-embedder-policy')).toBe(false);
    const worker = await host.request('/g/demo/b1/game.js?wasmThreads=1', { headers: workerHeaders });
    expect(worker.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(worker.headers.get('vary')).toContain('Sec-Fetch-Dest');
  });

  // WebKit matches 'self' against nothing in a sandboxed (opaque-origin) frame, so on an iPhone a draft frame could not
  // fetch its own asset manifest and every owner saw "Try again" (2026-11-29). Its policy must name this host itself.
  it('names the games origin beside self in a sandboxed frame policy', async () => {
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      gamesOrigin: 'https://games.example.test:10000',
      version: 'test',
      workerScript,
      authorize: async () => true,
    });
    const policy = (await host.request(`/d/demo/b1/${'a'.repeat(43)}/`)).headers.get('content-security-policy') ?? '';
    expect(policy).toContain('sandbox allow-scripts allow-pointer-lock');
    for (const directive of ['connect-src', 'script-src', 'img-src', 'worker-src']) {
      expect(policy).toMatch(new RegExp(`${directive} 'self' https://games\\.example\\.test:10000`, 'u'));
    }
    expect(policy).not.toMatch(/'self'(?! https:\/\/games\.example\.test:10000)/u);
  });

  it('leaves draft storage fallbacks configurable for the Mini realm', async () => {
    const script = await app().request(`/d/demo/b1/${'a'.repeat(43)}/__ogm_preview_bootstrap.js`);
    expect(script.status).toBe(200);
    const frame = { fetch: vi.fn() };
    runInNewContext(await script.text(), { window: frame, navigator: {} });

    const storage = Reflect.get(frame, 'localStorage');
    storage.setItem('player', 'test');
    expect(storage.getItem('player')).toBe('test');
    expect(Reflect.get(frame, 'caches')).toBeUndefined();
    expect(Reflect.get(frame, 'indexedDB')).toBeUndefined();
    for (const name of ['localStorage', 'caches', 'indexedDB']) {
      const get = () => {
        throw new TypeError(`mini subset: ${name} is not available`);
      };
      Object.defineProperty(frame, name, { get });
      expect(() => Reflect.get(frame, name)).toThrow(name);
    }
  });

  // The /audio-debug page compares a game-like (CSP-sandboxed, opaque-origin) frame with an open one on the phone; the
  // sandboxed copy is only a fair stand-in if its policy is exactly what a game's /d/ document gets.
  it('serves the audio diagnostic frames sandboxed like a game draft and open', async () => {
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      gamesOrigin: 'https://games.example.test:10000',
      version: 'test',
      workerScript,
      authorize: async () => true,
    });
    const draft = (await host.request(`/d/demo/b1/${'a'.repeat(43)}/`)).headers.get('content-security-policy');
    const sandboxed = await host.request('/diag/audio/sandboxed.html');
    expect(sandboxed.status).toBe(200);
    expect(sandboxed.headers.get('content-security-policy')).toBe(draft);
    const open = await host.request('/diag/audio/open.html');
    expect(open.status).toBe(200);
    expect(open.headers.get('content-security-policy')).not.toContain('sandbox');
    expect(open.headers.get('content-security-policy')).toContain('frame-ancestors https://app.example.test');
    const script = await host.request('/diag/audio/frame.js');
    expect(script.headers.get('content-type')).toContain('javascript');
    expect(await script.text()).toContain('AudioContext');
    expect((await host.request('/diag/audio/other.html')).status).toBe(404);
  });

  it('fails closed and rechecks draft grants on every request', async () => {
    let allowed = true;
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      releaseGate: true,
      authorizationReuseMs: 0 /* the reuse window is covered by its own test */,
      authorize: async ({ grant }) => Boolean(grant && allowed),
    });
    const token = 'a'.repeat(43);
    expect((await host.request('/g/demo/b1/')).status).toBe(404);
    expect((await host.request(`/a/${blobSha}.webp`)).status).toBe(404);
    const draft = await host.request(`/d/demo/b1/${token}/`);
    expect(draft.status).toBe(200);
    expect(draft.headers.get('content-security-policy')).toContain('sandbox allow-scripts allow-pointer-lock');
    allowed = false;
    expect((await host.request(`/d/demo/b1/${token}/game.js`)).status).toBe(404);
    const unavailable = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      releaseGate: true,
    });
    expect((await unavailable.request('/g/demo/b1/')).status).toBe(404);
  });

  it('identifies a missing artifact only after authorizing a complete build', async () => {
    let allowed = false;
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      releaseGate: true,
      authorizationReuseMs: 0,
      authorize: async () => allowed,
    });
    const header = 'x-ogm-artifact-status';
    const missing = `/d/demo/b1/${'a'.repeat(43)}/assets/missing.js`;
    const assertMissing = async (path: string, evidence: string | null) => {
      const response = await host.request(path);
      expect(response.status).toBe(404);
      expect(response.headers.get(header)).toBe(evidence);
    };
    await assertMissing(missing, null);
    allowed = true;
    await assertMissing('/d/demo/b1/invalid/assets/missing.js', null);
    await assertMissing(missing, 'missing');
    await unlink(join(build, '.complete'));
    await assertMissing(missing, null);
  });

  it('keeps a filesystem lookup error distinct from a missing artifact', async () => {
    const name = 'unresolved.js';
    await symlink(name, join(build, name));

    const response = await app().request(`/d/demo/b1/${'a'.repeat(43)}/${name}`);

    expect(response.status).toBe(503);
    expect(response.headers.get('x-ogm-artifact-status')).toBeNull();
  });

  it('accepts one request-bound proof and never caches the response', async () => {
    const secret = 'test-internal-secret';
    const authorize = vi.fn(async () => true);
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      authorizationReuseMs: 60_000,
      artifactProofSecret: secret,
      authorize,
    });
    const proof = createArtifactProof(secret, 'GET', '/h/demo/b1/game.js');
    const headers = { 'x-ogm-artifact-proof': proof };
    expect((await host.request('/h/demo/b1/game.js')).status).toBe(404);
    expect((await host.request('/h/demo/b1/index.html', { headers })).status).toBe(404);
    const first = await host.request('/h/demo/b1/game.js', { headers });
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect((await host.request('/h/demo/b1/game.js', { headers })).status).toBe(404);
    expect(authorize).not.toHaveBeenCalled();
  });

  it('serves complete preview bytes only with a matching single-use internal proof', async () => {
    const previewId = 'preview-12345678-1234-1234-1234-123456789abc';
    const preview = join(root, '.previews', 'demo', '.builds', previewId);
    await mkdir(preview, { recursive: true });
    await writeFile(join(preview, 'index.html'), '<!doctype html><script src="./game.js"></script>');
    await writeFile(join(preview, 'game.js'), 'preview bytes');
    await markComplete(preview);
    const secret = 'test-internal-secret';
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      artifactProofSecret: secret,
    });
    const path = `/hp/demo/${previewId}/game.js`;
    expect((await host.request(path)).status).toBe(404);
    const proof = createArtifactProof(secret, 'GET', path);
    const headers = { 'x-ogm-artifact-proof': proof };
    expect((await host.request(`/hp/demo/${previewId}/other.js`, { headers })).status).toBe(404);
    const result = await host.request(path, { headers });
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(await result.text()).toBe('preview bytes');
    expect((await host.request(path, { headers })).status).toBe(404);
    expect((await host.request(`/h/demo/${previewId}/game.js`, { headers })).status).toBe(404);

    for (const query of ['', '?frameObserver=2']) {
      const htmlPath = `/hp/demo/${previewId}/index.html${query}`;
      const html = await host.request(htmlPath, {
        headers: { 'x-ogm-artifact-proof': createArtifactProof(secret, 'GET', htmlPath) },
      });
      expect(html.status).toBe(200);
      expect(await html.text()).toContain(
        `<script src="./${PREVIEW_BOOTSTRAP_FILE}"></script><script src="./game.js"></script>`,
      );
    }
    const bootstrapPath = `/hp/demo/${previewId}/${PREVIEW_BOOTSTRAP_FILE}`;
    expect((await host.request(bootstrapPath)).status).toBe(404);
    const bootstrap = await host.request(bootstrapPath, {
      headers: { 'x-ogm-artifact-proof': createArtifactProof(secret, 'GET', bootstrapPath) },
    });
    expect(bootstrap.headers.get('cache-control')).toBe('no-store');
    expect(await bootstrap.text()).toBe(PREVIEW_BOOTSTRAP);
  });

  it('reports release authorization failures as retryable but continues to deny revoked access', async () => {
    let unavailable = true;
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      releaseGate: true,
      authorize: async () => {
        if (unavailable) throw new DOMException('timeout', 'TimeoutError');
        return false;
      },
    });
    expect((await host.request(`/a/${blobSha}.webp`)).status).toBe(503);
    expect((await host.request('/g/demo/b1')).status).toBe(503);
    unavailable = false;
    expect((await host.request(`/a/${blobSha}.webp`)).status).toBe(404);
    expect((await host.request('/g/demo/b1')).status).toBe(404);
  });

  it('records redacted authorization denials and timeouts without exposing grants', async () => {
    const diagnostics: unknown[] = [];
    let timeout = false;
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      authorize: async () => {
        if (timeout) throw new DOMException('sensitive details', 'TimeoutError');
        return false;
      },
      onAuthorizationFailure: (diagnostic) => diagnostics.push(diagnostic),
    });
    const grant = 'b'.repeat(43);
    expect((await host.request(`/d/demo/b1/${grant}/__ogm_frame_observer_v2.js?secret=hidden`)).status).toBe(404);
    timeout = true;
    const failed = await host.request(`/d/demo/b1/${grant}/a/${blobSha}.webp`);
    expect(failed.status).toBe(503);
    expect(failed.headers.get('retry-after')).toBe('1');
    expect(failed.headers.get('cache-control')).toBe('no-store');
    expect((await host.request(`/d/demo/b1/${grant}/media/ogm-variants/example.webp`)).status).toBe(503);
    expect((await host.request('/d/demo/b1/short/__ogm_audio_output_v2.js')).status).toBe(404);
    await unlink(join(build, '.complete'));
    expect((await host.request(`/d/demo/b1/${grant}/__ogm_audio_output_v2.js`)).status).toBe(404);
    expect(diagnostics).toEqual([
      { gameId: 'demo', buildId: 'b1', resource: '__ogm_frame_observer_v2.js', outcome: 'not_allowed' },
      { gameId: 'demo', buildId: 'b1', resource: `a/${blobSha}.webp`, outcome: 'timeout' },
      {
        gameId: 'demo',
        buildId: 'b1',
        resource: `sha256:${createHash('sha256').update('media/ogm-variants/example.webp').digest('hex')}`,
        outcome: 'timeout',
      },
      { gameId: 'demo', buildId: 'b1', resource: '__ogm_audio_output_v2.js', outcome: 'invalid_grant' },
      { gameId: 'demo', buildId: 'b1', resource: '__ogm_audio_output_v2.js', outcome: 'incomplete' },
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain(grant);
    expect(JSON.stringify(diagnostics)).not.toContain('hidden');
    expect(JSON.stringify(diagnostics)).not.toContain('sensitive details');
    expect(JSON.stringify(diagnostics)).not.toContain('example.webp');
  });

  it('batches every failed request with its timestamp during a burst', async () => {
    vi.useFakeTimers();
    try {
      const lines: string[] = [];
      const report = createAuthorizationLogger(
        (line) => lines.push(line),
        () => 1_000,
      );
      const host = createApp({
        root,
        appOrigin: 'https://app.example.test',
        version: 'test',
        workerScript,
        authorize: async () => {
          throw new DOMException('details', 'TimeoutError');
        },
        onAuthorizationFailure: report,
      });
      const token = 'b'.repeat(43);
      await Promise.all(
        Array.from({ length: 130 }, () => host.request(`/d/demo/b1/${token}/__ogm_audio_output_v2.js`)),
      );
      vi.advanceTimersByTime(50);
      expect(lines).toHaveLength(3);
      const requests = lines.flatMap((line) => JSON.parse(line).requests);
      expect(requests).toHaveLength(130);
      expect(
        requests.every(
          (entry: { outcome: string; timestamp: string }) =>
            entry.outcome === 'timeout' && entry.timestamp === '1970-01-01T00:00:01.000Z',
        ),
      ).toBe(true);
      expect(lines.join()).not.toContain(token);
    } finally {
      vi.useRealTimers();
    }
  });

  it('records a file miss separately after authorization succeeds', async () => {
    const diagnostics: unknown[] = [];
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      authorize: async () => true,
      onAuthorizationFailure: (diagnostic) => diagnostics.push(diagnostic),
    });
    expect((await host.request(`/d/demo/b1/${'b'.repeat(43)}/missing.js`)).status).toBe(404);
    expect((await host.request('/unknown?secret=hidden')).status).toBe(404);
    const previewCapability = 'pv-12345678-1234-1234-1234-123456789abc';
    expect((await host.request(`/p/demo/${previewCapability}/index.html`)).status).toBe(404);
    expect(diagnostics).toEqual([
      {
        gameId: 'demo',
        buildId: 'b1',
        resource: `sha256:${createHash('sha256').update('missing.js').digest('hex')}`,
        outcome: 'file_miss',
      },
      { resource: `sha256:${createHash('sha256').update('').digest('hex')}`, outcome: 'not_found' },
      { resource: `sha256:${createHash('sha256').update('').digest('hex')}`, outcome: 'not_found' },
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain(previewCapability);
  });

  it('denies public and bearer paths in private launch mode and accepts a per-request proof', async () => {
    const secret = 'private-host-test-secret';
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      requireGameGrants: true,
      artifactProofSecret: secret,
      authorize: async () => true,
    });
    const token = 'a'.repeat(43);
    expect((await host.request('/g/demo/b1')).status).toBe(404);
    expect((await host.request('/g/demo/b1/')).status).toBe(404);
    expect((await host.request(`/a/${blobSha}.webp`)).status).toBe(404);
    expect((await host.request(`/d/demo/b1/${token}/game.js`)).status).toBe(404);
    expect((await host.request(`/p/demo/${token}/index.html`)).status).toBe(404);
    expect((await host.request(`/l/demo/${token}/version/index.html`)).status).toBe(404);
    const path = '/h/demo/b1/game.js';
    expect((await host.request(path)).status).toBe(404);
    const proof = createArtifactProof(secret, 'GET', path);
    expect((await host.request(path, { headers: { 'x-ogm-artifact-proof': proof } })).status).toBe(200);
    expect((await host.request(path, { headers: { 'x-ogm-artifact-proof': proof } })).status).toBe(404);
  });

  it('keeps authorized draft and preview URLs during rollout while denying public files', async () => {
    const grant = 'a'.repeat(43);
    const alias = 'pv-11111111-1111-1111-1111-111111111111';
    const previewId = 'preview-22222222-2222-2222-2222-222222222222';
    const accessId = 'pv-33333333-3333-3333-3333-333333333333';
    const previewRoot = join(root, '.previews', 'demo');
    const preview = join(previewRoot, '.builds', previewId);
    await mkdir(preview, { recursive: true });
    await writeFile(join(preview, 'game.js'), 'preview bytes');
    await markComplete(preview);
    await writeFile(
      join(previewRoot, '1.json'),
      JSON.stringify({ gameId: 'demo', accessId, accessExpiresAt: '2999-01-01', buildId: previewId, answered: false }),
    );
    let authorized = true;
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      requireGameGrants: true,
      allowLegacyFrameAssets: true,
      authorizationReuseMs: 0,
      authorize: async (request) =>
        authorized && request.gameId === 'demo' && request.buildId === 'b1' && request.grant === grant,
      resolvePreview: async (gameId, token) => (authorized && gameId === 'demo' && token === alias ? accessId : null),
    });
    const draftUrl = `/d/demo/b1/${grant}/game.js`;
    const previewUrl = `/p/demo/${alias}/game.js`;
    expect((await host.request('/g/demo/b1/game.js')).status).toBe(404);
    expect((await host.request(`/a/${blobSha}.webp`)).status).toBe(404);
    expect((await host.request(draftUrl)).status).toBe(200);
    expect(await (await host.request(previewUrl)).text()).toBe('preview bytes');
    expect((await host.request(`/p/demo/${accessId}/game.js`)).status).toBe(404);
    authorized = false;
    expect((await host.request(draftUrl)).status).toBe(404);
    expect((await host.request(previewUrl)).status).toBe(404);
  });

  // No game has a release until #1505 backfills them, so the gate stays off and private family games keep loading.
  it('serves every complete build and blob as before #1473 while the release gate is off, still checking draft grants', async () => {
    const checked: object[] = [];
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      authorize: async (request) => {
        checked.push(request);
        return false;
      },
    });
    expect((await host.request('/g/demo/b1')).status).toBe(308);
    expect((await host.request('/g/demo/b1/')).status).toBe(200);
    expect((await host.request('/g/demo/b1/game.js')).status).toBe(200);
    expect((await host.request(`/a/${blobSha}.webp`)).status).toBe(200);
    expect(checked).toEqual([]);
    expect((await host.request(`/d/demo/b1/${'a'.repeat(43)}/`)).status).toBe(404);
    expect(checked).toEqual([{ gameId: 'demo', buildId: 'b1', grant: 'a'.repeat(43) }]);
  });

  // A boot fetches hundreds of files through one grant at once; one API call per file timed out on a loaded host and
  // 404ed most of Blobs' blobs (2026-11-29). Concurrent identical checks share one call; with reuse off, a settled check
  // is never reused, so a revoked grant is denied on the next request.
  it('shares one in-flight draft grant check across a burst and checks again afterwards', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let allowed = true;
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      authorizationReuseMs: 0,
      authorize: async () => {
        calls += 1;
        await gate;
        return allowed;
      },
    });
    const token = 'a'.repeat(43);
    const burst = Array.from({ length: 50 }, () => host.request(`/d/demo/b1/${token}/game.js`));
    await new Promise((resolve) => setTimeout(resolve, 250)); /* every request reaches its grant check */
    release();
    expect((await Promise.all(burst)).map((response) => response.status)).toEqual(Array(50).fill(200));
    expect(calls).toBe(1);
    allowed = false;
    expect((await host.request(`/d/demo/b1/${token}/game.js`)).status).toBe(404);
    expect(calls).toBe(2);
  });

  // Waves of files after the first burst each cost an API round trip: at load ~70 that was ~4.5 s per wave and Blobs took
  // over a minute to boot, with 8 s timeouts turning files into 503s (2026-12-03). An allowed grant is reused briefly;
  // a denial is never reused, and a revoked grant is denied once the reuse window ends.
  it('reuses an allowed grant check briefly, never a denial', async () => {
    let calls = 0;
    let allowed = true;
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      authorizationReuseMs: 200,
      authorize: async () => {
        calls += 1;
        return allowed;
      },
    });
    const token = 'a'.repeat(43);
    for (let wave = 0; wave < 5; wave += 1)
      expect((await host.request(`/d/demo/b1/${token}/game.js`)).status).toBe(200);
    expect(calls).toBe(1);
    allowed = false;
    expect((await host.request(`/d/demo/b1/${token}/game.js`)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect((await host.request(`/d/demo/b1/${token}/game.js`)).status).toBe(404);
    expect((await host.request(`/d/demo/b1/${token}/game.js`)).status).toBe(404);
    expect(calls).toBe(3);
  });

  // A sandboxed draft frame has an opaque origin: a shared blob it fetches by a runtime-built /a/ URL needs CORS
  // (Goblin Cellar's asset manifest failed with "Failed to load asset manifest", 2026-11-29).
  it('lets an opaque-origin draft frame read shared blobs', async () => {
    const response = await app().request(`/a/${blobSha}.webp`, { headers: { Origin: 'null' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });

  // #1668: the app fetches a game's loading track and plays it on its own AudioContext, which needs CORS; nothing else
  // in a published build becomes readable from other origins.
  it("lets the app read a published game's loading track, and only that", async () => {
    await mkdir(join(build, 'media'), { recursive: true });
    await writeFile(join(build, 'media', 'cellar.mp3'), 'mp3');
    const track = await app().request('/g/demo/b1/media/cellar.mp3', {
      headers: { Origin: 'https://app.example.test' },
    });
    expect(track.status).toBe(200);
    expect(track.headers.get('access-control-allow-origin')).toBe('*');
    const script = await app().request('/g/demo/b1/game.js', { headers: { Origin: 'https://app.example.test' } });
    expect(script.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('streams a complete build with the game header contract', async () => {
    const response = await app().request('/g/demo/b1/');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('content-security-policy')).toContain('frame-ancestors https://makeopen.games');
    expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-length')).toBe(String(Buffer.byteLength('<h1>demo</h1>')));
    expect(await response.text()).toBe('<h1>demo</h1>');
  });

  it('redirects a published build entry document to its stable shared content URL', async () => {
    const content = '<!doctype html><h1>shared</h1>';
    const hash = createHash('sha256').update(content).digest('hex');
    await writeFile(join(root, '_a', `${hash}.html`), content);
    await writeFile(
      join(build, 'assets', 'cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: 'demo',
        buildId: 'b1',
        built: '2026-11-01T00:00:00.000Z',
        sdkVersion: '1',
        tiers: ['desktop'],
        entries: [
          {
            sha256: hash,
            url: `/a/${hash}.html`,
            sourcePath: 'index.html',
            bytes: Buffer.byteLength(content),
            kind: 'code',
            phase: 'boot',
            tiers: ['*'],
          },
        ],
        totals: {
          desktop: {
            boot: { bytes: Buffer.byteLength(content), files: 1 },
            ready: { bytes: 0, files: 0 },
            stream: { bytes: 0, files: 0 },
          },
          mobile: { boot: { bytes: 0, files: 0 }, ready: { bytes: 0, files: 0 }, stream: { bytes: 0, files: 0 } },
          low: { boot: { bytes: 0, files: 0 }, ready: { bytes: 0, files: 0 }, stream: { bytes: 0, files: 0 } },
        },
      }),
    );
    const entry = await app().request('/g/demo/b1/');
    expect(entry.status).toBe(308);
    expect(entry.headers.get('location')).toBe(`/a/${hash}.html`);
    const shared = await app().request(`/a/${hash}.html`);
    expect(shared.headers.get('cache-control')).toBe('no-store');
    expect(await shared.text()).toBe('<!doctype html><h1>shared</h1>');
  });

  it('installs the versioned frame observer before game scripts only when requested', async () => {
    await writeFile(join(build, 'index.html'), '<!doctype html><script src="game.js"></script>');
    const response = await app().request('/g/demo/b1/index.html?frameObserver=2');
    const html = await response.text();
    expect(html).toContain('__ogm_frame_observer_v2.js');
    expect(html.indexOf('__ogm_frame_observer_v2.js')).toBeLessThan(html.indexOf('game.js'));
    const observer = await app().request('/g/demo/b1/__ogm_frame_observer_v2.js');
    expect(observer.headers.get('content-type')).toContain('text/javascript');
    expect(await observer.text()).toContain('gm-frame-ready');
    const ordinary = await app().request('/g/demo/b1/index.html');
    expect(await ordinary.text()).not.toContain('__ogm_frame_observer_v2.js');
  });

  // #1636, #1668: an iPhone game frame's own audio cannot start without a tap in the frame; the host plays the game's
  // audio graph itself. The shim must load before the game creates its AudioContext, or its first nodes are never
  // mirrored, and it must stay inert unless the host asked for the audio (Android and desktop play their own).
  it('installs the audio output hand-off before game scripts with the frame observer', async () => {
    await writeFile(join(build, 'index.html'), '<!doctype html><script src="game.js"></script>');
    const html = await (await app().request('/g/demo/b1/index.html?frameObserver=2')).text();
    expect(html.indexOf('__ogm_audio_output_v2.js')).toBeGreaterThan(-1);
    expect(html.indexOf('__ogm_audio_output_v2.js')).toBeLessThan(html.indexOf('game.js'));
    const shim = await app().request('/g/demo/b1/__ogm_audio_output_v2.js');
    expect(shim.headers.get('content-type')).toContain('text/javascript');
    const source = await shim.text();
    expect(source).toContain("ogmAudioOutput !== 'host'");
    expect(source).toContain("get('audioOutput') !== 'host') return;");
    expect(() => new Function(source)).not.toThrow();
  });

  // The deploy-free off switch (OGM_GAMES_AUDIO_OUTPUT=false): without the shim the host's handshake goes unanswered and
  // games play through their own frame again.
  it('leaves the audio hand-off out when switched off', async () => {
    await writeFile(join(build, 'index.html'), '<!doctype html><script src="game.js"></script>');
    const off = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      audioOutput: false,
    });
    const html = await (await off.request('/g/demo/b1/index.html?frameObserver=2')).text();
    expect(html).toContain('__ogm_frame_observer_v2.js');
    expect(html).not.toContain('__ogm_audio_output_v2.js');
  });

  it('installs the entry audio gate before game scripts even when audio mirroring is disabled', async () => {
    await writeFile(join(build, 'index.html'), '<!doctype html><script src="game.js"></script>');
    const off = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      audioOutput: false,
    });
    const html = await (await off.request('/g/demo/b1/index.html?frameObserver=2&entryAudio=hold')).text();
    expect(html.indexOf('__ogm_entry_audio_v1.js')).toBeGreaterThan(-1);
    expect(html.indexOf('__ogm_entry_audio_v1.js')).toBeLessThan(html.indexOf('game.js'));
    expect(html).not.toContain('__ogm_audio_output_v2.js');
    const script = await (await off.request('/g/demo/b1/__ogm_entry_audio_v1.js')).text();
    expect(() => new Function(script)).not.toThrow();
    const ordinary = await (await off.request('/g/demo/b1/index.html?frameObserver=2')).text();
    expect(ordinary).not.toContain('__ogm_entry_audio_v1.js');
  });

  it('redirects a build root without a trailing slash so relative URLs stay inside the build', async () => {
    const response = await app().request('/g/demo/b1');

    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe('/g/demo/b1/');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('serves assets and applies nosniff to unknown extensions', async () => {
    const image = await app().request('/g/demo/b1/assets/x.webp');
    const unknown = await app().request('/g/demo/b1/assets/payload.bin');

    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/webp');
    expect(image.headers.get('permissions-policy')).toBe('microphone=(self), camera=(), geolocation=(), payment=()');
    expect(await image.text()).toBe('webp');
    expect(unknown.status).toBe(200);
    expect(unknown.headers.get('content-type')).toBe('application/octet-stream');
    expect(unknown.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('caches only verified, unchanged hashed assets under a session grant', async () => {
    const token = 'z'.repeat(43);
    const bytes = 'globalThis.ready = true;';
    const digest = createHash('sha256').update(bytes).digest('hex');
    const name = 'assets/index-abcdefgh.js';
    const phases = () => ({
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    });
    await writeFile(join(build, name), bytes);
    await writeFile(
      join(build, 'assets/cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: 'demo',
        buildId: 'b1',
        built: '2026-11-01T00:00:00.000Z',
        sdkVersion: '1',
        tiers: ['desktop'],
        entries: [
          {
            sha256: digest,
            sourcePath: name,
            url: `/a/${digest}.js`,
            bytes: bytes.length,
            kind: 'code',
            phase: 'boot',
            tiers: ['*'],
          },
        ],
        totals: { desktop: phases(), mobile: phases(), low: phases() },
      }),
    );
    const host = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      authorize: async () => ({ allowed: true, cacheable: true }),
    });
    const url = `/d/demo/b1/${token}/${name}`;
    expect((await host.request(url)).headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    await writeFile(join(build, `${name}.br`), brotliCompressSync('different body'));
    expect((await host.request(url, { headers: { 'Accept-Encoding': 'br' } })).headers.get('cache-control')).toBe(
      'no-store',
    );
    await unlink(join(build, `${name}.br`));
    await writeFile(join(build, name), 'globalThis.changed = true;');
    expect((await host.request(url)).headers.get('cache-control')).toBe('no-store');
  });

  it('serves AVIF display images with immutable caching', async () => {
    await writeFile(join(build, 'assets', 'image.avif'), 'avif');
    const response = await app().request('/g/demo/b1/assets/image.avif');
    expect(response.headers.get('content-type')).toBe('image/avif');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('serves gameplay trailers as MP4 video', async () => {
    await writeFile(join(build, 'trailer.mp4'), 'video');
    const response = await app().request('/g/demo/b1/trailer.mp4');
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(await response.text()).toBe('video');
    const partial = await app().request('/g/demo/b1/trailer.mp4', { headers: { Range: 'bytes=1-3' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe('bytes 1-3/5');
    expect(await partial.text()).toBe('ide');
    const suffix = await app().request('/g/demo/b1/trailer.mp4', { headers: { Range: 'bytes=-2' } });
    expect(await suffix.text()).toBe('eo');
    const invalid = await app().request('/g/demo/b1/trailer.mp4', { headers: { Range: 'bytes=10-' } });
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('content-range')).toBe('bytes */5');
  });

  it('returns headers without a body for HEAD', async () => {
    const response = await app().request('/g/demo/b1/index.html', { method: 'HEAD' });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe(String(Buffer.byteLength('<h1>demo</h1>')));
    expect(await response.text()).toBe('');
  });

  it('serves a shared blob with immutable headers and its sha ETag', async () => {
    const response = await app().request(`/a/${blobSha}.webp`);
    const headResponse = await app().request(`/a/${blobSha}.webp`, { method: 'HEAD' });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(response.headers.get('etag')).toBe(`"${blobSha}"`);
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(await response.text()).toBe('shared-webp');
    expect(headResponse.status).toBe(200);
    expect(headResponse.headers.get('etag')).toBe(`"${blobSha}"`);
    expect(await headResponse.text()).toBe('');
  });

  it.each([`${'a'.repeat(63)}.webp`, `${'A'.repeat(64)}.webp`, `${'a'.repeat(64)}.svg`, `../${blobSha}.webp`])(
    'returns no-store 404 for invalid blob name %s',
    async (file) => {
      const response = await app().request(`/a/${file}`);

      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
    },
  );

  it('serves the cache worker without caching it', async () => {
    const response = await app().request('/game-cache.js');

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('service-worker-allowed')).toBe('/g/');
    expect(await response.text()).toContain('addEventListener');
  });

  it('compresses text with Brotli while leaving media uncompressed', async () => {
    const script = await app().request('/g/demo/b1/game.js', { headers: { 'Accept-Encoding': 'br' } });
    const image = await app().request('/g/demo/b1/assets/x.webp', { headers: { 'Accept-Encoding': 'br' } });

    expect(script.headers.get('content-encoding')).toBe('br');
    expect(script.headers.get('vary')).toBe('Accept-Encoding');
    expect(brotliDecompressSync(Buffer.from(await script.arrayBuffer())).toString()).toBe(
      'globalThis.demo = "compress me";\n'.repeat(20),
    );
    expect(image.headers.has('content-encoding')).toBe(false);
    expect(image.headers.has('vary')).toBe(false);
    expect(await image.text()).toBe('webp');
  });

  it('streams precompressed modern draft scripts and compresses rewritten legacy scripts', async () => {
    const token = 'a'.repeat(43);
    const phases = () => ({
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    });
    await writeFile(
      join(build, 'assets/cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: 'demo',
        buildId: 'b1',
        built: '2026-11-01T00:00:00.000Z',
        sdkVersion: '1',
        tiers: ['desktop'],
        entries: [],
        totals: { desktop: phases(), mobile: phases(), low: phases() },
      }),
    );
    await writeFile(join(build, 'game.js.br'), brotliCompressSync('precompressed draft'));
    const modern = await app().request(`/d/demo/b1/${token}/game.js`, { headers: { 'Accept-Encoding': 'br' } });
    expect(modern.headers.get('content-encoding')).toBe('br');
    expect(brotliDecompressSync(Buffer.from(await modern.arrayBuffer())).toString()).toBe('precompressed draft');
    await unlink(join(build, 'assets/cache-plan.json'));
    await writeFile(join(build, 'game.js'), 'import "/g/demo/b1/other.js"');
    const legacy = await app().request(`/d/demo/b1/${token}/game.js`, { headers: { 'Accept-Encoding': 'br' } });
    expect(legacy.headers.get('content-encoding')).toBe('br');
    expect(brotliDecompressSync(Buffer.from(await legacy.arrayBuffer())).toString()).toContain('./other.js');
  });

  it('scopes only root-relative references and serves private build assets', async () => {
    const token = 'z'.repeat(43);
    const name = `${blobSha}.webp`;
    await mkdir(join(build, 'a'));
    await writeFile(join(build, 'a', name), 'private');
    await writeFile(join(build, 'index.html'), `<img src=https://cdn.example/url(/a/${name})>`);
    await writeFile(
      join(build, 'game.js'),
      `fetch('/g/demo/b1/a/${name}'); fetch('/a/${name}'); fetch(new URL('/a/${name}', 'https://cdn.example')); fetch('https://cdn.example/a/${name}'); fetch('//cdn.example/g/demo/b1/a/${name}'); fetch('https://cdn.example/foo( /a/${name})'); fetch('https://cdn.example/foo(/g/demo/b1/a/${name})');`,
    );
    const text = await (await app().request(`/d/demo/b1/${token}/game.js`)).text();
    expect(text).toContain(`fetch('./a/${name}')`);
    expect(text).toContain(`new URL('./a/${name}', 'https://cdn.example')`);
    expect(text).toContain(`https://cdn.example/a/${name}`);
    expect(text).toContain(`//cdn.example/g/demo/b1/a/${name}`);
    expect(text).toContain(`https://cdn.example/foo( /a/${name})`);
    expect(text).toContain(`https://cdn.example/foo(/g/demo/b1/a/${name})`);
    expect(text).not.toContain(`cdn.example/d/`);
    expect(text).not.toContain(token);
    const html = await (await app().request(`/d/demo/b1/${token}/index.html`)).text();
    expect(html).toContain(`src=https://cdn.example/url(/a/${name})`);
    expect(html).not.toContain(token);
    expect(await (await app().request(`/d/demo/b1/${token}/a/${name}`)).text()).toBe('private');
  });

  it('invalidates a cached unchanged scan when the build file is replaced', async () => {
    const token = 'z'.repeat(43);
    const script = join(build, 'game.js');
    await writeFile(script, `fetch('https://cdn.example/a/${blobSha}.webp')`);
    const first = await (await app().request(`/d/demo/b1/${token}/game.js`)).text();
    expect(first).toContain(`https://cdn.example/a/${blobSha}.webp`);
    await writeFile(script, `fetch('/a/${blobSha}.webp')`);
    const changed = await (await app().request(`/d/demo/b1/${token}/game.js`)).text();
    expect(changed).toContain(`fetch('./a/${blobSha}.webp')`);
  });

  it('resolves nested module imports, runtime fetches, CSS and unquoted HTML with an empty plan', async () => {
    const token = 'z'.repeat(43);
    const name = `${blobSha}.webp`;
    const phases = () => ({
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    });
    await writeFile(
      join(build, 'assets/cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: 'demo',
        buildId: 'b1',
        built: '2026-11-01T00:00:00.000Z',
        sdkVersion: '1',
        tiers: ['desktop'],
        entries: [],
        totals: { desktop: phases(), mobile: phases(), low: phases() },
      }),
    );
    await writeFile(
      join(build, 'index.html'),
      `<style>body{background:url(/a/${name})}</style><script src=/g/demo/b1/assets/main.js></script><img style="background:url(/a/${name})" src=https://cdn.example/url(/a/${name})>`,
    );
    await writeFile(
      join(build, 'assets/main.js'),
      `// don't confuse comment quotes\nimport '/g/demo/b1/game.js'; fetch('/g/demo/b1/data.json'); import('/a/${blobSha}.js'); new URL('/a/${name}', import.meta.url);`,
    );
    await writeFile(join(build, 'assets/game.css'), `a{background:url(/a/${name})}`);
    const html = await (await app().request(`/d/demo/b1/${token}/`)).text();
    expect(html).toContain('src=./assets/main.js');
    expect(html).toContain(`src=https://cdn.example/url(/a/${name})`);
    expect(html).toContain(`background:url(./a/${name})`);
    const script = await (await app().request(`/d/demo/b1/${token}/assets/main.js`)).text();
    expect(script).toContain("import '../game.js'");
    expect(script).toContain("fetch('./data.json')");
    expect(script).toContain(`import('../a/${blobSha}.js')`);
    expect(script).toContain(`new URL('../a/${name}', import.meta.url)`);
    expect(await (await app().request(`/d/demo/b1/${token}/assets/game.css`)).text()).toContain(`url(../a/${name})`);
    expect(script).not.toContain(token);
  });

  it('serves a fork of a legacy build using its source plan and scoped URLs', async () => {
    const validSha = createHash('sha256').update('shared-webp').digest('hex');
    await writeFile(join(root, '_a', `${validSha}.webp`), 'shared-webp');
    const phases = () => ({
      boot: { bytes: 0, files: 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    });
    await writeFile(
      join(build, 'assets/cache-plan.json'),
      JSON.stringify({
        version: 1,
        gameId: 'demo',
        buildId: 'b1',
        built: '2026-11-01T00:00:00.000Z',
        sdkVersion: '1',
        tiers: ['desktop'],
        entries: [
          { sha256: blobSha, url: `/a/${blobSha}.webp`, bytes: 1, kind: 'sprite', phase: 'boot', tiers: ['*'] },
          { sha256: validSha, url: `/a/${validSha}.webp`, bytes: 11, kind: 'sprite', phase: 'boot', tiers: ['*'] },
        ],
        totals: { desktop: phases(), mobile: phases(), low: phases() },
      }),
    );
    await writeFile(join(build, 'game.js'), `import '/g/demo/b1/other.js'; fetch('/a/${blobSha}.webp');`);
    await writeFile(join(build, 'index.html'), '<script src=/g/demo/b1/game.js></script>');
    await mkdir(join(root, 'fork'));
    await symlink(build, join(root, 'fork', 'b2'), 'dir');
    const token = 'a'.repeat(43);
    const script = await (await app().request(`/d/fork/b2/${token}/game.js`)).text();
    expect(script).toContain('./other.js');
    expect(script).toContain(`./a/${blobSha}.webp`);
    expect(await (await app().request(`/d/fork/b2/${token}/a/${blobSha}.webp`)).text()).toBe('shared-webp');
    let allowed = true;
    const privateHost = createApp({
      root,
      appOrigin: 'https://app.example.test',
      version: 'test',
      workerScript,
      authorizationReuseMs: 0,
      authorize: async () => ({ allowed, cacheable: allowed }),
    });
    expect((await privateHost.request(`/d/fork/b2/${token}/a/${blobSha}.webp`)).headers.get('cache-control')).toBe(
      'no-store',
    );
    const blob = await privateHost.request(`/d/fork/b2/${token}/a/${validSha}.webp`);
    expect(blob.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect((await privateHost.request(`/d/fork/b2/${token}/index.html`)).headers.get('cache-control')).toBe('no-store');
    await unlink(join(root, '_a', `${validSha}.webp`));
    const missing = await privateHost.request(`/d/fork/b2/${token}/a/${validSha}.webp`);
    expect(missing.status).toBe(404);
    expect(missing.headers.get('x-ogm-artifact-status')).toBe('missing');
    allowed = false;
    const revoked = await privateHost.request(`/d/fork/b2/${token}/a/${validSha}.webp`);
    expect(revoked.status).toBe(404);
    expect(revoked.headers.get('cache-control')).toBe('no-store');
    expect(revoked.headers.has('x-ogm-artifact-status')).toBe(false);
    expect(await (await app().request('/g/fork/b2/game.js')).text()).toContain('/g/fork/b2/other.js');
    expect(await (await app().request('/g/fork/b2/')).text()).toContain('src=/g/fork/b2/game.js');
  });

  it('serves a precompressed Brotli file when one is present', async () => {
    const encoded = brotliCompressSync('precompressed body');
    await writeFile(join(build, 'pre.js'), 'uncompressed body');
    await writeFile(join(build, 'pre.js.br'), encoded);

    const response = await app().request('/g/demo/b1/pre.js', { headers: { 'Accept-Encoding': 'br' } });

    expect(response.headers.get('content-encoding')).toBe('br');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(encoded);
  });

  it('compresses text with gzip when Brotli is unavailable to the client', async () => {
    const response = await app().request('/g/demo/b1/game.js', { headers: { 'Accept-Encoding': 'gzip' } });

    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(gunzipSync(Buffer.from(await response.arrayBuffer())).toString()).toBe(
      'globalThis.demo = "compress me";\n'.repeat(20),
    );
  });

  it('does not set cookies when the request carries one', async () => {
    const response = await app().request('/g/demo/b1/', { headers: { Cookie: 'session=secret' } });

    expect(response.status).toBe(200);
    expect(response.headers.has('set-cookie')).toBe(false);
  });

  it('strips a Set-Cookie header from every game response', async () => {
    const application = app();
    application.get('/g/cookie-probe', (context) => {
      context.header('Set-Cookie', 'probe=1');
      return context.text('ok');
    });

    const response = await application.request('/g/cookie-probe');

    expect(response.status).toBe(200);
    expect(response.headers.has('set-cookie')).toBe(false);
  });

  it('hides incomplete builds while preserving game security headers', async () => {
    await unlink(join(build, '.complete'));

    const response = await app().request('/g/demo/b1/');

    expect(response.status).toBe(404);
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('cache-control')).toBe('no-store');

    await markComplete(build);
    const completed = await app().request('/g/demo/b1/');
    expect(completed.status).toBe(200);
    expect(completed.headers.get('cache-control')).toBe('no-store');
  });

  it.each([
    '/g/Demo/b1/',
    '/g/demo/Demo/',
    `/g/${'a'.repeat(65)}/b1/`,
    '/g/demo/b1/%2e%2e/index.html',
    '/g/demo/b1/assets/%2e%2e/%2e%2e/index.html',
    '/g/demo/b1/assets/',
  ])('returns 404 for invalid or unsafe path %s', async (path) => {
    const response = await app().request(path);

    expect(response.status).toBe(404);
    expect(response.headers.has('set-cookie')).toBe(false);
  });

  it('returns the health contract without caching it', async () => {
    const response = await app().request('/healthz');

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({
      ok: true,
      service: 'games-host',
      version: '0123456789abcdef0123456789abcdef01234567',
      uptimeSec: 12,
    });
  });

  it('reports an occupied port as a startup failure without logging environment values', async () => {
    const blocker = createServer();
    blocker.listen(0, '127.0.0.1');
    await once(blocker, 'listening');
    const address = blocker.address();
    if (address === null || typeof address === 'string') {
      throw new Error('port blocker did not bind a TCP port');
    }

    const originalExitCode = process.exitCode;
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const server = main(
        {
          OGM_GAMES_PORT: String(address.port),
          OGM_GAMES_ROOT: root,
          OGM_APP_ORIGIN: 'https://makeopen.games',
          OGM_API_INTERNAL_URL: 'http://127.0.0.1:4300',
          OGM_ARTIFACT_PROOF_SECRET: 'test-artifact-proof-secret',
        },
        { readRuntime: () => 'globalThis.OGMFrameRuntime = {};' },
      );

      await once(server, 'error');

      expect(process.exitCode).toBe(1);
      expect(errorLog).toHaveBeenCalledWith(JSON.stringify({ event: 'server-error', service: 'games-host' }));
    } finally {
      process.exitCode = originalExitCode;
      errorLog.mockRestore();
      blocker.close();
      await once(blocker, 'close');
    }
  });
});
