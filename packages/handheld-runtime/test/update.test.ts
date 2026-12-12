import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PairClaimRequestSchema, PairClaimResponseSchema, PairJsonSchema } from '../../contracts/src/devices.js';
import { handheldGameStampSchema, handheldLibrarySchema, ogmPakManifestSchema } from '../../contracts/src/handheld.js';
import { checkLibrary, parseClaim, parsePair, type Library } from '../js/player/library-check.js';
import type { NetClient, NetResult } from '../js/player/net.js';
import { createUpdater, type OgmFs } from '../js/player/update.js';

const root = '/sd/OGM';
const run = '/run';
const runtime = `${root}/runtime`;
const gameDir = `${root}/games/pocket-dash`;
const credentialPath = `${root}/data/credential.json`;
const deviceId = 'dev_01JF0000000000000000000000';
const oldBuild = 'build_01JF91M3N5P7Q9R1S3T5V7W9X0';
const newBuild = 'build_01JF91M3N5P7Q9R1S3T5V7W9X1';
const oldRuntime = '0.3.0';
const newRuntime = '0.3.1';
const apiBase = 'https://ogm.example.test/api/v1';
const time = Date.parse('2026-12-15T08:30:00Z');
const done: NetResult = { status: 'done', http: 200, curl: 0, bytes: 0 };

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../../contracts/fixtures/${name}`, import.meta.url), 'utf8'));
}

function digest(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

class Card implements OgmFs {
  entries = new Map<string, string | null>();
  space = Infinity;
  interruptWrite?: string;

  readText(path: string) {
    return this.entries.get(path) ?? null;
  }

  writeAtomic(path: string, contents: string) {
    if (path === this.interruptWrite) throw new Error('interrupted write');
    if (!this.stat(posix.dirname(path))?.isDir) throw new Error(`missing parent for ${path}`);
    this.entries.set(path, contents);
  }

  put(path: string, contents: string) {
    this.mkdirp(posix.dirname(path));
    this.writeAtomic(path, contents);
  }

  json(path: string, value: unknown) {
    this.put(path, JSON.stringify(value));
  }

  rename(from: string, to: string) {
    if (!this.entries.has(from) || !this.stat(posix.dirname(to))?.isDir) throw new Error('missing rename path');
    for (const [path, contents] of this.entries) {
      if (path === from || path.startsWith(`${from}/`)) {
        this.entries.set(to + path.slice(from.length), contents);
        this.entries.delete(path);
      }
    }
  }

  remove(path: string, options: { recursive?: boolean } = {}) {
    this.entries.delete(path);
    if (options.recursive) {
      for (const entry of this.entries.keys()) {
        if (entry.startsWith(`${path}/`)) this.entries.delete(entry);
      }
    }
  }

  list(path: string) {
    return [...this.entries.keys()]
      .filter((entry) => posix.dirname(entry) === path)
      .map((entry) => posix.basename(entry));
  }

  stat(path: string) {
    const contents = this.entries.get(path);
    return contents === undefined ? null : { isDir: contents === null, size: Buffer.byteLength(contents ?? '') };
  }

  mkdirp(path: string) {
    if (this.entries.has(path)) return;
    if (path !== '/') this.mkdirp(posix.dirname(path));
    this.entries.set(path, null);
  }

  free() {
    return this.space;
  }

  sha256(path: string) {
    const contents = this.readText(path);
    return contents === null ? null : digest(contents);
  }
}

function harness() {
  const fs = new Card();
  const sys = {
    env: vi.fn(
      (name: string) =>
        ({
          OGM_ROOT: root,
          OGM_RUN: run,
          OGM_RUNTIME: `${runtime}/${oldRuntime}`,
        })[name] ?? null,
    ),
    net: vi.fn(() => ({ up: true })),
    battery: vi.fn<() => { percent: number; charging: boolean } | null>(() => null),
  };
  const library = handheldLibrarySchema.parse(fixture('handheld/library.json')) as Library;
  library.games.splice(1);
  library.games[0].sha256 = digest('game pak');
  library.games[0].sizeBytes = 'game pak'.length;
  library.runtime!.sha256 = digest('runtime pak');
  library.runtime!.sizeBytes = 'runtime pak'.length;
  const response = PairClaimResponseSchema.parse(fixture('devices/pair-claim.response.json'));
  const { deviceToken, userId, displayName } = response;
  const credential = { deviceToken, userId, displayName, apiBase };
  const errors = new Map<string, NetResult>();
  fs.json(credentialPath, credential);
  fs.mkdirp(run);
  fs.put(`${runtime}/current`, `${oldRuntime}\n`);
  fs.put(`${runtime}/${oldRuntime}/run.sh`, '');
  fs.put(`${gameDir}/current`, `${oldBuild}\n`);
  fs.json(`${gameDir}/${oldBuild}/game.json`, { version: '1.2.0' });
  fs.json(`${gameDir}/${oldBuild}/ogmpak.json`, { v: 1 });
  const net = {
    get: vi.fn<NetClient['get']>(async (url, out) => {
      const error = errors.get(url);
      if (error) return error;
      if (url.includes('/library?')) fs.json(out, library);
      else fs.put(out, url.includes('/runtime/') ? 'runtime pak' : 'game pak');
      return done;
    }),
    post: vi.fn<NetClient['post']>(async (_url, bodyPath, out) => {
      PairClaimRequestSchema.parse(JSON.parse(fs.readText(bodyPath)!));
      fs.json(out, { ...response, apiBase });
      return done;
    }),
    unpak: vi.fn<NetClient['unpak']>(async (_in, out) => {
      if (out.startsWith(runtime)) {
        fs.put(`${out}/run.sh`, '');
        fs.json(`${out}/runtime.json`, { v: 1, version: newRuntime, target: 'miyoo-mini' });
      } else {
        fs.json(`${out}/ogmpak.json`, { v: 1, slug: library.games[0].slug, kind: library.games[0].kind });
      }
      return done;
    }),
    progress: vi.fn(() => 0),
  };
  const platform = {
    fs,
    sys,
    net,
    nowMs: vi.fn(() => time),
    identity: async () => ({ deviceId, publicKey: 'A'.repeat(43) }),
  };
  return { fs, sys, net, platform, library, response, errors };
}

describe('Player update wire contracts', () => {
  const cases = [
    'handheld/library.json',
    ...readdirSync(new URL('../../contracts/fixtures/handheld-negative', import.meta.url))
      .filter((name) => name.startsWith('library.'))
      .map((name) => `handheld-negative/${name}`),
  ];
  it.each(cases)('agrees with HX-01 for %s', (path) => {
    const input = fixture(path);
    expect(checkLibrary(input)).toBe(handheldLibrarySchema.safeParse(input).success);
  });

  it('reads HX-23 pair and claim fixtures and rejects an unexpected device', () => {
    const pair = fixture('devices/pair-json.json');
    const claim = fixture('devices/pair-claim.response.json');
    expect(Boolean(parsePair(pair))).toBe(PairJsonSchema.safeParse(pair).success);
    expect(Boolean(parseClaim(claim, deviceId))).toBe(PairClaimResponseSchema.safeParse(claim).success);
    expect(parseClaim(claim, 'dev_01JF0000000000000000000001')).toBeNull();
    expect(parsePair({ ...PairJsonSchema.parse(pair), claimToken: 'ogp1.invalid' })).toBeNull();
  });

  it('permits plain HTTP only for an opted-in loopback fixture', () => {
    const { library } = harness();
    library.games[0].url = library.games[0].url.replace('https://ogm.example.test', 'http://127.0.0.1:8060');
    expect(checkLibrary(library)).toBe(false);
    expect(checkLibrary(library, true)).toBe(true);
    library.games[0].url = library.games[0].url.replace('127.0.0.1', 'ogm.example.test');
    expect(checkLibrary(library, true)).toBe(false);
  });
});

describe('Player updates', () => {
  it('opens offline without requests and preserves installed games', async () => {
    const { fs, sys, net, platform } = harness();
    const updater = createUpdater(platform);
    sys.net.mockReturnValue({ up: false });
    await expect(updater.applyStagedOnStart()).resolves.toEqual({ restart: false });
    await updater.backgroundCheck();
    expect(updater.state().phase).toBe('offline');
    expect(net.get).not.toHaveBeenCalled();
    expect(net.post).not.toHaveBeenCalled();
    expect(fs.readText(`${gameDir}/current`)).toBe(`${oldBuild}\n`);
  });

  it('makes no request when unpaired', async () => {
    const { fs, net, platform } = harness();
    fs.remove(credentialPath);
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().phase).toBe('unpaired');
    expect(net.get).not.toHaveBeenCalled();
    expect(net.post).not.toHaveBeenCalled();
  });

  it('pairs before checking and persists the credential once', async () => {
    const { fs, net, platform, response } = harness();
    fs.remove(credentialPath);
    fs.json(`${root}/pair.json`, { ...PairJsonSchema.parse(fixture('devices/pair-json.json')), apiBase });
    const updater = createUpdater(platform, { autoDownload: false });
    await updater.backgroundCheck();
    expect(net.post).toHaveBeenCalledOnce();
    expect(net.post.mock.calls[0][3]?.auth).toBeFalsy();
    expect(net.get.mock.calls[0][2]?.auth).toBe(true);
    expect(fs.readText(`${run}/net/auth.hdr`)).toBe(`Authorization: Bearer ${response.deviceToken}\n`);
    expect(JSON.parse(fs.readText(credentialPath)!)).not.toHaveProperty('deviceId');
    expect(fs.readText(`${root}/pair.json`)).toBeNull();
  });

  it.each([
    [401, 'pairing_invalid'],
    [409, 'pairing_used'],
    [410, 'pairing_expired'],
    [422, 'pairing_key'],
  ])('archives a rejected pair on HTTP %i', async (http, code) => {
    const { fs, net, platform } = harness();
    fs.remove(credentialPath);
    fs.json(`${root}/pair.json`, fixture('devices/pair-json.json'));
    net.post.mockResolvedValue({ status: 'error', http, code: 'server', curl: 22, bytes: 0 });
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state()).toMatchObject({ phase: 'error', error: { code } });
    expect(fs.readText(`${root}/pair.rejected.json`)).not.toBeNull();
    expect(net.get).not.toHaveBeenCalled();
  });

  it('stages both paks without touching current and installs on the next offline launch', async () => {
    const { fs, sys, platform, net } = harness();
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().phase).toBe('ready');
    expect(updater.state().items.map((item) => item.status)).toEqual(['staged', 'staged']);
    expect(net.get.mock.calls.slice(1).map((call) => call[2]?.resume)).toEqual([true, true]);
    expect(fs.readText(`${gameDir}/current`)).toBe(`${oldBuild}\n`);
    expect(fs.readText(`${runtime}/current`)).toBe(`${oldRuntime}\n`);
    sys.net.mockReturnValue({ up: false });
    const fresh = createUpdater(platform);
    await expect(fresh.applyStagedOnStart()).resolves.toEqual({ restart: true });
    expect(fs.readText(`${gameDir}/current`)).toBe(`${newBuild}\n`);
    expect(fs.readText(`${gameDir}/previous`)).toBe(`${oldBuild}\n`);
    expect(fs.readText(`${runtime}/pending`)).toBe(`0\n${newRuntime}\n`);
    expect(fs.readText(`${runtime}/previous`)).toBe(`${oldRuntime}\n`);
    expect(
      handheldGameStampSchema.parse(JSON.parse(fs.readText(`${gameDir}/${newBuild}/game.json`)!)),
    ).not.toHaveProperty('exportId');
    expect(net.get).toHaveBeenCalledTimes(3);
  });

  it('keeps a deferred game staged until the replacement Player becomes healthy', async () => {
    const { fs, sys, platform, library } = harness();
    library.games[0].minRuntime = newRuntime;
    library.runtime!.version = newRuntime;
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().items.map((item) => item.status)).toEqual(['deferred', 'staged']);
    await expect(updater.updateAll()).resolves.toEqual({ restart: true });
    expect(fs.readText(`${gameDir}/current`)).toBe(`${oldBuild}\n`);
    const previousEnv = sys.env.getMockImplementation()!;
    sys.env.mockImplementation((name) => (name === 'OGM_RUNTIME' ? `${runtime}/${newRuntime}` : previousEnv(name)));
    const fresh = createUpdater(platform);
    await expect(fresh.applyStagedOnStart()).resolves.toEqual({ restart: false });
    expect(fs.readText(`${gameDir}/current`)).toBe(`${oldBuild}\n`);
    fresh.markHealthy();
    expect(fs.readText(`${runtime}/pending`)).toBeNull();
    expect(fs.readText(`${gameDir}/current`)).toBe(`${newBuild}\n`);
  });

  it('finishes runtime cleanup after an interruption clearing the trial', async () => {
    const { fs, sys, platform, library } = harness();
    const env = sys.env.getMockImplementation()!;
    sys.env.mockImplementation((name) => (name === 'OGM_RUNTIME' ? `${runtime}/${newRuntime}` : env(name)));
    const marker = `${runtime}/${newRuntime}/.ok`;
    fs.put(`${runtime}/current`, `${newRuntime}\n`);
    fs.put(`${runtime}/previous`, `${oldRuntime}\n`);
    fs.put(`${runtime}/${newRuntime}/run.sh`, 'healthy runtime');
    fs.json(marker, { sha256: library.runtime!.sha256 });
    fs.put(`${runtime}/0.2.9/run.sh`, 'obsolete runtime');
    fs.put(`${runtime}/0.3.2/run.sh`, 'newer stage');

    createUpdater(platform).markHealthy();

    expect(fs.stat(`${runtime}/0.2.9`)).toBeNull();
    expect(fs.stat(marker)).toBeNull();
    expect(fs.readText(`${runtime}/${oldRuntime}/run.sh`)).toBe('');
    expect(fs.readText(`${runtime}/${newRuntime}/run.sh`)).toBe('healthy runtime');
    expect(fs.readText(`${runtime}/0.3.2/run.sh`)).toBe('newer stage');
  });

  it('does not offer a rolled back version or remove an unlisted installed game', async () => {
    const { fs, platform, library, net } = harness();
    fs.put(`${runtime}/bad`, `${newRuntime}\n`);
    library.games = [];
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state()).toMatchObject({
      phase: 'upToDate',
      items: [],
      notice: expect.stringContaining('Back on 0.3.0'),
    });
    expect(fs.readText(`${gameDir}/current`)).toBe(`${oldBuild}\n`);
    expect(net.get).toHaveBeenCalledOnce();
  });

  it('ignores prior bad versions even after a later runtime is rolled back', async () => {
    const { fs, platform, library } = harness();
    library.games = [];
    const dir = `${runtime}/${newRuntime}`;
    fs.put(`${runtime}/bad`, `0.5.0\n${newRuntime}\n`);
    fs.put(`${dir}/run.sh`, '');
    fs.json(`${dir}/runtime.json`, { v: 1, target: 'miyoo-mini', version: newRuntime });
    fs.json(`${dir}/.ok`, { sha256: library.runtime!.sha256 });
    const updater = createUpdater(platform);
    await expect(updater.applyStagedOnStart()).resolves.toEqual({ restart: false });
    await updater.backgroundCheck();
    expect(updater.state()).toMatchObject({ phase: 'upToDate', items: [], notice: expect.stringContaining('0.5.0') });
  });

  it('reclaims failed runtime payloads before applying the space gate to a replacement', async () => {
    const { fs, platform, library } = harness();
    const failed = `${runtime}/0.4.0`;
    fs.put(`${failed}/run.sh`, 'bad runtime');
    fs.put(`${runtime}/bad`, '0.4.0\n');
    fs.put(`${runtime}/previous`, '0.2.8\n');
    fs.put(`${runtime}/0.2.8/run.sh`, 'previous runtime');
    fs.free = () => (fs.stat(failed) ? 0 : Infinity);
    library.games = [];

    const updater = createUpdater(platform);
    await updater.backgroundCheck();

    expect(updater.state().items.map((item) => item.status)).toEqual(['staged']);
    expect(fs.stat(failed)).toBeNull();
    expect(fs.readText(`${runtime}/bad`)).toBe('0.4.0\n');
    expect(fs.readText(`${runtime}/${oldRuntime}/run.sh`)).toBe('');
    expect(fs.readText(`${runtime}/0.2.8/run.sh`)).toBe('previous runtime');
  });

  it('skips the runtime declined by this launch without adding it to the bad versions', async () => {
    const { fs, sys, platform, library, net } = harness();
    library.games = [];
    const env = sys.env.getMockImplementation()!;
    sys.env.mockImplementation((name) => (name === 'OGM_SKIPPED_RUNTIME' ? newRuntime : env(name)));
    const dir = `${runtime}/${newRuntime}`;
    fs.put(`${dir}/run.sh`, '');
    fs.json(`${dir}/runtime.json`, { v: 1, target: 'miyoo-mini', version: newRuntime });
    fs.json(`${dir}/.ok`, { sha256: library.runtime!.sha256 });

    const updater = createUpdater(platform);
    await expect(updater.applyStagedOnStart()).resolves.toEqual({ restart: false });
    await updater.backgroundCheck();

    expect(net.get).toHaveBeenCalledOnce();
    expect(updater.state()).toMatchObject({ phase: 'upToDate', items: [] });
    expect(fs.readText(`${runtime}/current`)).toBe(`${oldRuntime}\n`);
    expect(fs.readText(`${runtime}/bad`)).toBeNull();
  });

  it('requests restart after the pointer swap even if status cannot be persisted', async () => {
    const { fs, platform, library } = harness();
    library.games = [];
    await createUpdater(platform).backgroundCheck();
    fs.interruptWrite = `${root}/data/update-state.json`;
    const updater = createUpdater(platform);
    await expect(updater.applyStagedOnStart()).resolves.toEqual({ restart: true });
    expect(updater.state()).toMatchObject({ phase: 'restarting', error: { code: 'io' } });
    expect(fs.readText(`${runtime}/current`)).toBe(`${newRuntime}\n`);
  });

  it('recovers a verified game moved before its current-pointer write', async () => {
    const { fs, platform, library } = harness();
    library.runtime = null;
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    fs.interruptWrite = `${gameDir}/current`;
    await updater.updateAll();
    expect(fs.readText(`${gameDir}/current`)).toBe(`${oldBuild}\n`);
    expect(fs.readText(`${gameDir}/previous`)).toBe(`${oldBuild}\n`);
    expect(fs.readText(`${gameDir}/${newBuild}/.ok`)).not.toBeNull();
    fs.interruptWrite = undefined;
    await createUpdater(platform).applyStagedOnStart();
    expect(fs.readText(`${gameDir}/current`)).toBe(`${newBuild}\n`);
    expect(fs.readText(`${gameDir}/${newBuild}/.ok`)).toBeNull();
  });

  it('finishes pruning old game builds after the current pointer was written', async () => {
    const { fs, platform, library } = harness();
    const obsoleteBuild = 'bld_01JF0000000000000000000003';
    fs.put(`${gameDir}/${obsoleteBuild}/game.js`, 'old build');
    fs.json(`${gameDir}/${newBuild}/game.json`, { version: '1.3.0' });
    fs.json(`${gameDir}/${newBuild}/ogmpak.json`, { v: 1 });
    fs.json(`${gameDir}/${newBuild}/.ok`, { sha256: library.games[0].sha256 });
    fs.put(`${gameDir}/previous`, `${oldBuild}\n`);
    fs.put(`${gameDir}/current`, `${newBuild}\n`);

    await createUpdater(platform).applyStagedOnStart();

    expect(fs.readText(`${gameDir}/current`)).toBe(`${newBuild}\n`);
    expect(fs.readText(`${gameDir}/previous`)).toBe(`${oldBuild}\n`);
    expect(fs.stat(`${gameDir}/${oldBuild}/ogmpak.json`)).not.toBeNull();
    expect(fs.stat(`${gameDir}/${obsoleteBuild}`)).toBeNull();
    expect(fs.stat(`${gameDir}/${newBuild}/.ok`)).toBeNull();
  });

  it('discards bad paks, retries once, and never extracts a bad digest', async () => {
    const { fs, platform, library, net } = harness();
    library.runtime = null;
    library.games[0].sha256 = digest('corrupt?');
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().items[0]).toMatchObject({ status: 'failed', error: 'checksum' });
    expect(net.get).toHaveBeenCalledTimes(3);
    expect(net.unpak).not.toHaveBeenCalled();
    expect(fs.list(`${root}/cache/downloads`)).toEqual([]);
  });

  it('stages a game with a manifest within the native 1 MiB limit', async () => {
    const { fs, platform, library, net } = harness();
    library.runtime = null;
    const manifest = ogmPakManifestSchema.parse(fixture('handheld/pak-manifest/ogm.json'));
    manifest.slug = library.games[0].slug;
    const sha256 = digest('x');
    for (let index = 0; index < 5_000; index++) {
      manifest.files[`media/extra-${index}.png`] = { size: 1, sha256 };
      manifest.sizeBytes++;
    }
    const json = JSON.stringify(ogmPakManifestSchema.parse(manifest));
    expect(Buffer.byteLength(json)).toBeGreaterThan(512 * 1024);
    expect(Buffer.byteLength(json)).toBeLessThan(1024 * 1024);
    net.unpak.mockImplementation(async (_in, out) => {
      fs.put(`${out}/ogmpak.json`, json);
      return done;
    });

    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().items[0]).toMatchObject({ status: 'staged' });
  });

  it('does not activate a runtime whose inner manifest claims another version', async () => {
    const { fs, platform, library, net } = harness();
    library.games = [];
    net.unpak.mockImplementation(async (_in, out) => {
      fs.put(`${out}/run.sh`, '');
      fs.json(`${out}/runtime.json`, { v: 1, version: '0.4.0', target: 'miyoo-mini' });
      return done;
    });
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().items[0]).toMatchObject({ status: 'failed', error: 'checksum' });
    await expect(updater.applyStagedOnStart()).resolves.toEqual({ restart: false });
    expect(fs.readText(`${runtime}/current`)).toBe(`${oldRuntime}\n`);
  });

  it('reports an item failure while staging other successful downloads', async () => {
    const { platform, library, errors } = harness();
    errors.set(library.games[0].url, { status: 'error', http: 404, curl: 22, code: 'notfound', bytes: 0 });
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state()).toMatchObject({
      phase: 'ready',
      items: [{ status: 'failed', error: 'notfound' }, { status: 'staged' }],
    });
  });

  it.each(['manual', 'background'])('refreshes a superseded download on a %s retry', async (retry) => {
    const { fs, platform, library, errors, net } = harness();
    library.runtime = null;
    const [game] = library.games;
    const missingUrl = game.url;
    errors.set(missingUrl, { status: 'error', http: 404, curl: 22, code: 'notfound', bytes: 0 });
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().items[0]).toMatchObject({ status: 'failed', error: 'notfound' });

    const replacement = 'bld_01JF0000000000000000000003';
    game.url = game.url.replace(game.buildId, replacement);
    game.buildId = replacement;
    net.get.mockClear();
    if (retry === 'manual') {
      await updater.updateAll();
      expect(fs.readText(`${gameDir}/current`)).toBe(`${replacement}\n`);
    } else {
      platform.nowMs.mockReturnValue(time + 30_000);
      await updater.backgroundCheck();
      expect(updater.state().items[0]).toMatchObject({ buildId: replacement, status: 'staged' });
    }
    expect(net.get.mock.calls.map(([url]) => url)).toEqual([expect.stringContaining('/library?'), game.url]);
  });

  it('resumes an interrupted download on reconnect before the next scheduled library check', async () => {
    const { fs, platform, library, net } = harness();
    const [game] = library.games;
    const download = `${root}/cache/downloads/${game.sha256}.ogmpak`;
    const get = net.get.getMockImplementation()!;
    net.get.mockImplementationOnce(get).mockImplementationOnce(async () => {
      fs.put(`${download}.part`, 'game');
      return { status: 'error', http: 0, curl: 28, code: 'timeout', bytes: 4 };
    });
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().items.map((item) => item.status)).toEqual(['failed', 'staged']);

    net.get.mockImplementation(async (url, out, options) => {
      if (url === game.url) expect(fs.readText(`${out}.part`)).toBe('game');
      return get(url, out, options);
    });
    await updater.backgroundCheck();
    expect(net.get).toHaveBeenLastCalledWith(game.url, download, expect.objectContaining({ resume: true }));
    expect(updater.state().items.map((item) => item.status)).toEqual(['staged', 'staged']);
  });

  it.each(['library check', 'download'])(
    'rechecks when Wi-Fi reconnects before a %s reports its timeout',
    async (phase) => {
      const { fs, sys, platform, library, net } = harness();
      library.runtime = null;
      const [game] = library.games;
      const download = `${root}/cache/downloads/${game.sha256}.ogmpak`;
      const interrupted = deferred();
      const finishTransfer = deferred();
      const get = net.get.getMockImplementation()!;
      const duringDownload = phase === 'download';
      if (duringDownload) net.get.mockImplementationOnce(get);
      net.get.mockImplementationOnce(async () => {
        if (duringDownload) fs.put(`${download}.part`, 'game');
        sys.net.mockReturnValue({ up: false });
        interrupted.resolve();
        await finishTransfer.promise;
        return { status: 'error', http: 0, curl: 28, code: 'timeout', bytes: 4 };
      });
      const updater = createUpdater(platform);
      const checking = updater.backgroundCheck();
      await interrupted.promise;

      sys.net.mockReturnValue({ up: true });
      const reconnected = updater.backgroundCheck();
      const interruptedAt = duringDownload ? 2 : 1;
      expect(net.get).toHaveBeenCalledTimes(interruptedAt);
      finishTransfer.resolve();
      await Promise.all([checking, reconnected]);

      expect(net.get).toHaveBeenCalledTimes(interruptedAt + 2);
      expect(net.get).toHaveBeenLastCalledWith(game.url, download, expect.objectContaining({ resume: true }));
      expect(updater.state().items[0]).toMatchObject({ status: 'staged' });
    },
  );

  it('installs staged updates before retrying a timed-out background check', async () => {
    const { fs, platform, library, net } = harness();
    library.runtime = null;
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    platform.nowMs.mockReturnValue(time + library.checkAfterSec * 1000);
    const selectedBuilds: Array<string | null> = [];
    net.get.mockImplementation(async () => {
      selectedBuilds.push(fs.readText(`${gameDir}/current`));
      if (selectedBuilds.length < 3) void updater.backgroundCheck();
      return { status: 'error', http: 0, curl: 28, code: 'timeout', bytes: 0 };
    });

    const checking = updater.backgroundCheck();
    const installing = updater.updateAll();
    await Promise.all([checking, installing]);

    expect(selectedBuilds).toEqual([`${oldBuild}\n`, `${newBuild}\n`]);
    expect(fs.readText(`${gameDir}/current`)).toBe(`${newBuild}\n`);
  });

  it('keeps bearer authorization on the paired origin', async () => {
    const { platform, library, net } = harness();
    library.games[0].url = library.games[0].url.replace('ogm.example.test', 'cdn.example.test');
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(net.get.mock.calls[0][2]?.auth).toBe(true);
    expect(net.get.mock.calls[1][2]?.auth).toBe(false);
    expect(net.get.mock.calls[2][2]?.auth).toBe(true);
  });

  it('clears revoked credentials and does not re-check within the retry interval', async () => {
    const { fs, platform, net } = harness();
    net.get.mockResolvedValueOnce({ status: 'error', http: 401, curl: 22, code: 'auth', bytes: 0 });
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state()).toMatchObject({ phase: 'error', account: null, error: { code: 'auth' } });
    expect(fs.readText(credentialPath)).toBeNull();
    await updater.backgroundCheck();
    expect(net.get).toHaveBeenCalledOnce();
  });

  it('does not download below battery or disk-space gates', async () => {
    const { fs, sys, platform, net } = harness();
    sys.battery.mockReturnValue({ percent: 15, charging: false });
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().phase).toBe('available');
    sys.battery.mockReturnValue({ percent: 8, charging: false });
    await updater.updateAll();
    expect(updater.state().error?.code).toBe('battery');
    sys.battery.mockReturnValue({ percent: 8, charging: true });
    fs.space = 0;
    await updater.updateAll();
    expect(updater.state().error?.code).toBe('space');
    expect(net.get).toHaveBeenCalledOnce();
  });

  it('credits bytes of a resumable pak toward the space gate', async () => {
    const { fs, platform, net, library } = harness();
    library.runtime = null;
    const [game] = library.games;
    const download = `${root}/cache/downloads/${game.sha256}.ogmpak`;
    fs.put(`${download}.part`, 'game');
    fs.space = Math.ceil(8 * 1024 * 1024 + 2.2 * game.sizeBytes) - 4;
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(net.get).toHaveBeenLastCalledWith(game.url, download, expect.objectContaining({ resume: true }));
    expect(updater.state().phase).toBe('ready');
  });

  it('reclaims obsolete pak downloads after a valid library check and preserves the active partial', async () => {
    const { fs, sys, platform, library, net } = harness();
    library.runtime = null;
    const [game] = library.games;
    const downloads = `${root}/cache/downloads`;
    const obsolete = `${downloads}/${digest('obsolete pak')}.ogmpak`;
    const active = `${downloads}/${game.sha256}.ogmpak`;
    fs.put(obsolete, 'obsolete pak');
    fs.put(`${obsolete}.part`, 'obsolete');
    fs.put(`${active}.part`, 'game');
    fs.put(`${downloads}/readme.txt`, 'keep');

    sys.net.mockReturnValueOnce({ up: false });
    await createUpdater(platform).backgroundCheck();
    expect(fs.readText(`${obsolete}.part`)).toBe('obsolete');
    net.get.mockResolvedValueOnce({ status: 'error', http: 500, curl: 22, code: 'server', bytes: 0 });
    await createUpdater(platform).backgroundCheck();
    expect(fs.readText(`${obsolete}.part`)).toBe('obsolete');

    const get = net.get.getMockImplementation()!;
    net.get.mockImplementation(async (url, out, options) => {
      if (out === active) expect(fs.readText(`${out}.part`)).toBe('game');
      return get(url, out, options);
    });
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().phase).toBe('ready');
    expect(fs.stat(obsolete)).toBeNull();
    expect(fs.stat(`${obsolete}.part`)).toBeNull();
    expect(fs.readText(`${downloads}/readme.txt`)).toBe('keep');
  });

  it('reclaims interrupted extractions for superseded builds before checking space', async () => {
    const { fs, platform, library } = harness();
    const [game] = library.games;
    const stages = `${root}/cache/staged/${game.slug}`;
    const obsolete = [`${stages}/${oldBuild}.tmp`, `${runtime}/${oldRuntime}.tmp`];
    for (const dir of obsolete) fs.put(`${dir}/partial`, 'incomplete extraction');
    fs.put(`${runtime}/notes.tmp/keep`, 'unrelated directory');
    fs.free = () => (obsolete.some((dir) => fs.stat(dir)) ? 0 : Infinity);

    const updater = createUpdater(platform);
    await updater.backgroundCheck();

    expect(updater.state().items.map((item) => item.status)).toEqual(['staged', 'staged']);
    for (const dir of obsolete) expect(fs.stat(dir)).toBeNull();
    expect(fs.readText(`${runtime}/notes.tmp/keep`)).toBe('unrelated directory');
    expect(fs.readText(`${runtime}/${oldRuntime}/run.sh`)).toBe('');
  });

  it('reclaims superseded verified stages before checking space for replacements', async () => {
    const { fs, platform, library, net } = harness();
    const updater = createUpdater(platform, { installOnStart: false });
    await updater.backgroundCheck();
    const game = library.games[0];
    const obsolete = [`${root}/cache/staged/${game.slug}/${game.buildId}`, `${runtime}/${newRuntime}`];
    for (const dir of obsolete) expect(fs.stat(`${dir}/.ok`)).not.toBeNull();
    fs.put(`${root}/cache/staged/another-game/${oldBuild}/.ok`, 'unrelated stage');
    fs.put(`${runtime}/previous`, '0.2.9\n');
    fs.put(`${runtime}/0.2.9/run.sh`, 'fallback runtime');
    fs.free = () => (obsolete.some((dir) => fs.stat(dir)) ? 0 : Infinity);

    const nextBuild = 'build_01JF91M3N5P7Q9R1S3T5V7W9X2';
    game.url = game.url.replace(game.buildId, nextBuild);
    game.buildId = nextBuild;
    const nextRuntime = '0.3.2';
    library.runtime!.url = library.runtime!.url.replace(library.runtime!.version, nextRuntime);
    library.runtime!.version = nextRuntime;
    const unpak = net.unpak.getMockImplementation()!;
    net.unpak.mockImplementation(async (input, out) => {
      const result = await unpak(input, out);
      if (out === `${runtime}/${nextRuntime}`) {
        fs.json(`${out}/runtime.json`, { v: 1, version: nextRuntime, target: 'miyoo-mini' });
      }
      return result;
    });
    platform.nowMs.mockReturnValue(time + library.checkAfterSec * 1000);

    await updater.backgroundCheck();

    for (const dir of obsolete) expect(fs.stat(dir)).toBeNull();
    expect(fs.readText(`${root}/cache/staged/another-game/${oldBuild}/.ok`)).toBe('unrelated stage');
    expect(fs.readText(`${runtime}/${oldRuntime}/run.sh`)).toBe('');
    expect(fs.readText(`${runtime}/0.2.9/run.sh`)).toBe('fallback runtime');
    expect(updater.state().items.map((item) => item.status)).toEqual(['staged', 'staged']);
  });

  it('reuses verified paks after a restart between extraction and the staging marker', async () => {
    const { fs, platform, library, net } = harness();
    const [game] = library.games;
    const stages = `${root}/cache/staged/${game.slug}`;
    const unmarked = [`${stages}/${oldBuild}`, `${stages}/${newBuild}`, `${runtime}/${newRuntime}`];
    for (const dir of unmarked) fs.put(`${dir}/unpacked`, 'extracted but not marked');
    fs.put(`${root}/cache/downloads/${game.sha256}.ogmpak`, 'game pak');
    fs.put(`${root}/cache/downloads/${library.runtime!.sha256}.ogmpak`, 'runtime pak');
    fs.free = () => (unmarked.some((dir) => fs.stat(dir)) ? 0 : Infinity);

    const updater = createUpdater(platform);
    await updater.backgroundCheck();

    expect(updater.state().items.map((item) => item.status)).toEqual(['staged', 'staged']);
    expect(net.get).toHaveBeenCalledOnce();
    for (const dir of unmarked) expect(fs.stat(`${dir}/unpacked`)).toBeNull();
    expect(fs.readText(`${runtime}/${oldRuntime}/run.sh`)).toBe('');
  });

  it('reclaims an unmarked runtime extraction after the library supersedes it', async () => {
    const { fs, platform, library } = harness();
    const obsolete = `${runtime}/0.3.9`;
    fs.put(`${obsolete}/run.sh`, 'extracted but not marked');
    fs.put(`${runtime}/previous`, '0.2.9\n');
    fs.put(`${runtime}/0.2.9/run.sh`, 'fallback runtime');
    fs.free = () => (fs.stat(obsolete) ? 0 : Infinity);
    library.games = [];

    const updater = createUpdater(platform);
    await updater.backgroundCheck();

    expect(fs.stat(obsolete)).toBeNull();
    expect(fs.readText(`${runtime}/${oldRuntime}/run.sh`)).toBe('');
    expect(fs.readText(`${runtime}/0.2.9/run.sh`)).toBe('fallback runtime');
    expect(updater.state().items).toMatchObject([{ to: newRuntime, status: 'staged' }]);
  });

  it('retries an unmarked extraction from the cached library after a write failure', async () => {
    const { fs, platform, library, net } = harness();
    library.runtime = null;
    const dir = `${root}/cache/staged/${library.games[0].slug}/${newBuild}`;
    fs.interruptWrite = `${dir}/.ok`;
    fs.free = () => (fs.stat(dir) ? 0 : Infinity);
    const updater = createUpdater(platform);
    await updater.backgroundCheck();
    expect(updater.state().items[0]).toMatchObject({ status: 'failed', error: 'io' });

    fs.interruptWrite = undefined;
    await updater.updateAll();

    expect(updater.state().items[0].status).toBe('installed');
    expect(fs.readText(`${gameDir}/current`)).toBe(`${newBuild}\n`);
    expect(net.get).toHaveBeenCalledTimes(2);
  });

  it('discards an oversized partial before checking space for a fresh transfer', async () => {
    const { fs, platform, library, net } = harness();
    library.runtime = null;
    const [game] = library.games;
    const archive = `${root}/cache/downloads/${game.sha256}.ogmpak`;
    fs.put(`${archive}.part`, 'larger than the advertised pak');
    fs.free = () => (fs.stat(`${archive}.part`) ? 0 : Infinity);

    const updater = createUpdater(platform);
    await updater.backgroundCheck();

    expect(fs.stat(`${archive}.part`)).toBeNull();
    expect(net.get).toHaveBeenLastCalledWith(game.url, archive, expect.objectContaining({ resume: true }));
    expect(updater.state().items[0].status).toBe('staged');
  });

  it('replaces incomplete staged payloads with matching verification markers', async () => {
    const { fs, platform, library, net } = harness();
    const [game] = library.games;
    const gameStage = `${root}/cache/staged/${game.slug}/${game.buildId}`;
    const runtimeStage = `${runtime}/${newRuntime}`;
    fs.json(`${gameStage}/.ok`, { sha256: game.sha256 });
    fs.json(`${runtimeStage}/.ok`, { sha256: library.runtime!.sha256 });
    fs.json(`${runtimeStage}/runtime.json`, { v: 1, target: 'miyoo-mini', version: newRuntime });
    fs.free = () => (fs.stat(gameStage) || fs.stat(runtimeStage) ? 0 : Infinity);

    const updater = createUpdater(platform);
    await updater.backgroundCheck();

    expect(net.get.mock.calls.map(([url]) => url)).toEqual([
      expect.stringContaining('/library?'),
      game.url,
      library.runtime!.url,
    ]);
    await expect(updater.updateAll()).resolves.toEqual({ restart: true });
    expect(fs.readText(`${gameDir}/current`)).toBe(`${newBuild}\n`);
    expect(fs.readText(`${runtime}/current`)).toBe(`${newRuntime}\n`);
  });

  it('installs with one press while a background download is pending', async () => {
    const { fs, platform, net } = harness();
    const get = net.get.getMockImplementation()!;
    const entered = deferred();
    const unblock = deferred();
    net.get.mockImplementation(async (url, out, options) => {
      if (url.includes('/files/games/')) {
        entered.resolve();
        await unblock.promise;
      }
      return get(url, out, options);
    });
    const updater = createUpdater(platform);
    const checking = updater.backgroundCheck();
    await entered.promise;
    const installation = updater.updateAll();
    unblock.resolve();
    await checking;
    await expect(installation).resolves.toEqual({ restart: true });
    expect(net.get).toHaveBeenCalledTimes(3);
    expect(fs.readText(`${runtime}/current`)).toBe(`${newRuntime}\n`);
    expect(fs.readText(`${gameDir}/current`)).toBe(`${newBuild}\n`);
  });

  it('honors checkAfterSec and persists the last successful check', async () => {
    const { platform, net, sys } = harness();
    const updater = createUpdater(platform, { autoDownload: false });
    await updater.backgroundCheck();
    await updater.backgroundCheck();
    expect(net.get).toHaveBeenCalledOnce();
    platform.nowMs.mockReturnValue(time + 21_601_000);
    await updater.backgroundCheck();
    expect(net.get).toHaveBeenCalledTimes(2);
    sys.net.mockReturnValue({ up: false });
    const fresh = createUpdater(platform);
    await fresh.backgroundCheck();
    expect(fresh.state()).toMatchObject({ phase: 'offline', lastCheckedAt: new Date(time + 21_601_000).toISOString() });
  });
});
