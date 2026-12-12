import {
  buildIdPattern,
  checkLibrary,
  compareVersions,
  isoTime,
  jsonObject,
  parseClaim,
  parseCredential,
  parseHttpUrl,
  parsePair,
  runtimeVersion,
  sha256Pattern,
  slugPattern,
  validIdentity,
  type Credential,
  type Library,
  type LibraryGame,
} from './library-check.js';
import type { NetClient, NetErrorCode } from './net.js';

export interface OgmFs {
  readText(path: string): string | null;
  writeAtomic(path: string, contents: string): void;
  rename(from: string, to: string): void;
  remove(path: string, options?: { recursive?: boolean }): void;
  list(path: string): string[];
  stat(path: string): { size: number; isDir: boolean } | null;
  mkdirp(path: string): void;
  free(path: string): number;
  sha256(path: string): string | null;
}

export interface OgmSys {
  env(name: string): string | null;
  net(): { up: boolean };
  battery(): { percent: number; charging: boolean } | null;
}

export interface UpdatePlatform {
  fs: OgmFs;
  sys: OgmSys;
  net: NetClient;
  nowMs(): number;
  identity(): Promise<{ deviceId: string; publicKey: string }>;
}

export type UpdateErrorCode =
  NetErrorCode | 'battery' | 'pairing_invalid' | 'pairing_used' | 'pairing_expired' | 'pairing_key';

export type UpdateItem = {
  kind: 'game' | 'runtime';
  key: string;
  title: string;
  from: string | null;
  to: string;
  buildId?: string;
  url: string;
  sha256: string;
  sizeBytes: number;
  status: 'queued' | 'downloading' | 'verifying' | 'staged' | 'installed' | 'failed' | 'deferred';
  receivedBytes: number;
  error?: UpdateErrorCode;
};

export interface UpdateState {
  phase:
    | 'idle'
    | 'offline'
    | 'unpaired'
    | 'checking'
    | 'upToDate'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'installing'
    | 'restarting'
    | 'error';
  items: UpdateItem[];
  lastCheckedAt: string | null;
  account: string | null;
  error?: { code: UpdateErrorCode; message: string };
  notice?: string;
}

export interface UpdateSettings {
  autoDownload: boolean;
  installOnStart: boolean;
}

export interface Updater {
  state(): UpdateState;
  onChange(cb: (state: UpdateState) => void): () => void;
  applyStagedOnStart(): Promise<{ restart: boolean }>;
  backgroundCheck(): Promise<void>;
  updateAll(): Promise<{ restart: boolean }>;
  markHealthy(): void;
}

const messages: Record<UpdateErrorCode, string> = {
  offline: 'Wi-Fi is offline.',
  tls: 'Could not verify the OGM server. Check the device date.',
  auth: 'Pairing removed. Re-export from OGM.',
  notfound: 'The update could not be found.',
  server: 'OGM could not check for updates.',
  timeout: 'The update timed out.',
  checksum: 'The update did not pass verification.',
  space: 'Free some space on the SD card to update.',
  io: 'Could not read or write the update.',
  battery: 'Plug in to update.',
  pairing_invalid: 'This pairing file is invalid. Re-export from OGM.',
  pairing_used: 'This pairing file has already been used. Re-export from OGM.',
  pairing_expired: 'This pairing file has expired. Re-export from OGM.',
  pairing_key: 'Could not verify this device. Re-export from OGM.',
};

const pairErrors = new Map<number, UpdateErrorCode>([
  [401, 'pairing_invalid'],
  [409, 'pairing_used'],
  [410, 'pairing_expired'],
  [422, 'pairing_key'],
]);

type GameStage = {
  dir: string;
  buildId: string;
  title: string;
  installedAt: string;
  sha256: string;
  minRuntime?: string;
};
const noRestart = { restart: false };

export function createUpdater(platform: UpdatePlatform, settings: Partial<UpdateSettings> = {}): Updater {
  const { fs, sys, net } = platform;
  const root = (sys.env('OGM_ROOT') ?? '/mnt/SDCARD/OGM').replace(/\/+$/, '');
  const run = (sys.env('OGM_RUN') ?? '/tmp/ogm-run').replace(/\/+$/, '');
  const cache = `${root}/cache`;
  const downloads = `${cache}/downloads`;
  const staged = `${cache}/staged`;
  const games = `${root}/games`;
  const data = `${root}/data`;
  const runtimes = `${root}/runtime`;
  const statePath = `${data}/update-state.json`;
  const pendingPath = `${runtimes}/pending`;
  const credentialPath = `${data}/credential.json`;
  const allowHttp = sys.env('OGM_ALLOW_HTTP') === '1';
  const running = sys.env('OGM_RUNTIME')?.split('/').filter(Boolean).pop();
  const skippedRuntime = sys.env('OGM_SKIPPED_RUNTIME');
  const listeners = new Set<(state: UpdateState) => void>();
  let queue: Promise<unknown> = Promise.resolve();
  let background: Promise<void> | undefined;
  let backgroundRequested = false;
  let credential: Credential | null = null;
  let library: Library | null = null;
  let nextCheckAt = -Infinity;

  function readJson(path: string, maximum = 512 * 1024): unknown {
    const stat = fs.stat(path);
    if (!stat || stat.isDir || stat.size > maximum) return null;
    const contents = fs.readText(path);
    try {
      return contents === null ? null : JSON.parse(contents);
    } catch {
      return null;
    }
  }

  function firstLine(path: string): string | null {
    const stat = fs.stat(path);
    if (!stat || stat.isDir || stat.size > 256) return null;
    return fs.readText(path)?.split('\n', 1)[0]?.trim() || null;
  }

  function pointer(dir: string, name: string, pattern: RegExp): string | null {
    const value = firstLine(`${dir}/${name}`);
    return value && pattern.test(value) ? value : null;
  }

  function runtimeInUse(): string {
    return (
      (running && runtimeVersion.test(running) ? running : null) ??
      pointer(runtimes, 'current', runtimeVersion) ??
      pointer(runtimes, 'previous', runtimeVersion) ??
      '0.0.0'
    );
  }

  function pendingVersion(): string | null {
    const pending = firstLine(pendingPath);
    if (pending === null) return null;
    return fs.readText(pendingPath)?.split('\n')[1]?.trim() || pointer(runtimes, 'current', runtimeVersion);
  }

  function badVersions(): string[] {
    const path = `${runtimes}/bad`;
    const stat = fs.stat(path);
    if (!stat || stat.isDir || stat.size > 64 * 1024) return [];
    return (fs.readText(path) ?? '')
      .split('\n')
      .map((version) => version.trim())
      .filter((version) => runtimeVersion.test(version));
  }

  let state: UpdateState = { phase: 'idle', items: [], lastCheckedAt: null, account: null };
  let seenRollback: string | undefined;
  try {
    const saved = jsonObject(readJson(statePath));
    credential = parseCredential(readJson(credentialPath), allowHttp);
    state.lastCheckedAt = isoTime(saved?.lastCheckedAt) ? saved.lastCheckedAt : null;
    state.account = credential?.displayName ?? null;
    seenRollback = typeof saved?.seenRollback === 'string' ? saved.seenRollback : undefined;
    const [bad] = badVersions();
    if (bad && bad !== seenRollback) {
      state.notice = `Player ${bad} didn't start. Back on ${runtimeInUse()}.`;
      seenRollback = bad;
    } else if (pendingVersion() === runtimeInUse() && typeof saved?.notice === 'string') {
      state.notice = saved.notice;
    }
  } catch {
    state = { ...state, phase: 'error', error: { code: 'io', message: messages.io } };
  }

  function snapshot(): UpdateState {
    return { ...state, items: state.items.map((item) => ({ ...item })), error: state.error && { ...state.error } };
  }

  function change(next: Partial<UpdateState>): void {
    state = { ...state, ...next };
    for (const listener of listeners) listener(snapshot());
  }

  function fail(code: UpdateErrorCode): void {
    if (code === 'offline' || code === 'timeout') nextCheckAt = -Infinity;
    change({ phase: code === 'offline' ? 'offline' : 'error', error: { code, message: messages[code] } });
  }

  function persist(): void {
    try {
      fs.mkdirp(data);
      fs.writeAtomic(statePath, JSON.stringify({ ...state, seenRollback }));
    } catch {
      // Status is secondary to a committed pointer swap, which still needs
      // to restart the Player even if this optional write fails.
      change({ error: { code: 'io', message: messages.io } });
    }
  }

  function enqueue<T>(operation: () => Promise<T> | T, fallback: T): Promise<T> {
    const result = queue.then(operation).catch(() => {
      fail('io');
      return fallback;
    });
    queue = result;
    return result;
  }

  function gameCurrent(dir: string): string | null {
    for (const name of ['current', 'previous']) {
      const version = pointer(dir, name, buildIdPattern);
      if (
        version &&
        fs.stat(`${dir}/${version}/ogmpak.json`)?.isDir === false &&
        fs.stat(`${dir}/${version}/game.json`)?.isDir === false
      )
        return version;
    }
    return null;
  }

  function inspectStage(dir: string, slug: string, buildId: string): GameStage | null {
    const marker = jsonObject(readJson(`${dir}/.ok`, 1024));
    if (!marker) return null;
    const stamp = jsonObject(readJson(`${dir}/game.json`, 4096));
    if (
      !stamp ||
      stamp.slug !== slug ||
      stamp.buildId !== buildId ||
      typeof marker.sha256 !== 'string' ||
      !sha256Pattern.test(marker.sha256) ||
      stamp.pakSha256 !== marker.sha256 ||
      typeof stamp.title !== 'string' ||
      !isoTime(stamp.installedAt) ||
      fs.stat(`${dir}/ogmpak.json`)?.isDir !== false
    ) {
      return null;
    }
    return {
      dir,
      buildId,
      title: typeof stamp.version === 'string' ? `${stamp.title} ${stamp.version}` : stamp.title,
      installedAt: stamp.installedAt,
      sha256: marker.sha256,
      minRuntime:
        typeof marker.minRuntime === 'string' && runtimeVersion.test(marker.minRuntime) ? marker.minRuntime : undefined,
    };
  }

  function finishGameInstall(dir: string, buildId: string): void {
    const previous = pointer(dir, 'previous', buildIdPattern);
    for (const name of fs.list(dir)) {
      if (buildIdPattern.test(name) && name !== buildId && name !== previous)
        fs.remove(`${dir}/${name}`, { recursive: true });
    }
    if (previous && previous !== buildId) fs.remove(`${dir}/${previous}/.ok`);
    fs.remove(`${dir}/${buildId}/.ok`);
  }

  function installGames(): string[] {
    const installed: string[] = [];
    const slugs = new Set([...fs.list(staged), ...fs.list(games)]);
    for (const slug of slugs) {
      if (!slugPattern.test(slug)) continue;
      const gameDir = `${games}/${slug}`;
      const stagedDir = `${staged}/${slug}`;
      const current = gameCurrent(gameDir);
      if (current && current === pointer(gameDir, 'current', buildIdPattern) && fs.stat(`${gameDir}/${current}/.ok`)) {
        // The pointer was committed before its cleanup finished.
        finishGameInstall(gameDir, current);
      }
      // Scan the installed directory too. A power cut can happen after the
      // verified tree moves but before the pointer write completes.
      const candidates: GameStage[] = [];
      for (const dir of [stagedDir, gameDir]) {
        for (const buildId of fs.list(dir)) {
          if (buildId === current || !buildIdPattern.test(buildId)) continue;
          const path = `${dir}/${buildId}`;
          if (!fs.stat(`${path}/.ok`)) continue;
          const stage = inspectStage(path, slug, buildId);
          if (stage && !isDeferred(stage.minRuntime)) candidates.push(stage);
        }
      }
      candidates.sort((a, b) => b.installedAt.localeCompare(a.installedAt) || b.buildId.localeCompare(a.buildId));
      const selected = candidates[0];
      if (!selected) continue;
      const target = `${gameDir}/${selected.buildId}`;
      fs.mkdirp(gameDir);
      if (selected.dir !== target) {
        fs.remove(target, { recursive: true });
        fs.rename(selected.dir, target);
      }
      for (const other of candidates.slice(1)) {
        if (other.dir.startsWith(`${stagedDir}/`) && fs.stat(other.dir)) fs.remove(other.dir, { recursive: true });
      }
      if (current) fs.writeAtomic(`${gameDir}/previous`, `${current}\n`);
      fs.writeAtomic(`${gameDir}/current`, `${selected.buildId}\n`);
      finishGameInstall(gameDir, selected.buildId);
      const item = state.items.find(
        (candidate) => candidate.kind === 'game' && candidate.key === slug && candidate.buildId === selected.buildId,
      );
      if (item) item.status = 'installed';
      installed.push(selected.title);
    }
    return installed;
  }

  function validRuntime(dir: string, version: string): boolean {
    const manifest = jsonObject(readJson(`${dir}/runtime.json`, 128 * 1024));
    return (
      manifest?.v === 1 &&
      manifest.version === version &&
      manifest.target === 'miyoo-mini' &&
      fs.stat(`${dir}/run.sh`)?.isDir === false
    );
  }

  function selectStagedRuntime(): string | undefined {
    const current = runtimeInUse();
    const bad = new Set(badVersions());
    return fs
      .list(runtimes)
      .filter(
        (version) =>
          runtimeVersion.test(version) &&
          version !== skippedRuntime &&
          !bad.has(version) &&
          compareVersions(version, current) > 0,
      )
      .sort((a, b) => compareVersions(b, a))
      .find((version) => {
        const dir = `${runtimes}/${version}`;
        const digest = jsonObject(readJson(`${dir}/.ok`, 1024))?.sha256;
        return typeof digest === 'string' && sha256Pattern.test(digest) && validRuntime(dir, version);
      });
  }

  function install(): { restart: boolean } {
    if (pendingVersion() === runtimeInUse()) return noRestart;
    const version = selectStagedRuntime();
    const installed = installGames();
    if (version) {
      const previous = runtimeInUse();
      if (fs.stat(`${runtimes}/${previous}/run.sh`)?.isDir !== false) throw new Error('No fallback runtime');
      fs.writeAtomic(`${runtimes}/previous`, `${previous}\n`);
      // The trampoline only counts this marker when its version matches
      // current. Publishing it first keeps either side of the swap bootable.
      fs.writeAtomic(pendingPath, `0\n${version}\n`);
      fs.writeAtomic(`${runtimes}/current`, `${version}\n`);
      const item = state.items.find((candidate) => candidate.kind === 'runtime' && candidate.to === version);
      if (item) item.status = 'installed';
      installed.push(`Player ${version}`);
    }
    if (installed.length) {
      change({ phase: version ? 'restarting' : 'upToDate', notice: `Updated ${installed.join(' · ')}` });
    }
    return { restart: version !== undefined };
  }

  function revoke(): void {
    fs.remove(credentialPath);
    fs.remove(`${run}/net/auth.hdr`);
    fs.remove(`${run}/net/auth.origin`);
    credential = null;
    library = null;
    change({ account: null });
  }

  async function pair(): Promise<Credential | null> {
    const path = `${root}/pair.json`;
    if (!fs.stat(path)) {
      change({ phase: 'unpaired' });
      return null;
    }
    const pair = parsePair(readJson(path), allowHttp);
    if (!pair) {
      fs.rename(path, `${root}/pair.rejected.json`);
      fail('pairing_invalid');
      return null;
    }
    let identity: Awaited<ReturnType<UpdatePlatform['identity']>>;
    try {
      identity = await platform.identity();
      if (!validIdentity(identity)) throw new Error('Invalid device identity');
    } catch {
      fail('pairing_key');
      return null;
    }
    fs.mkdirp(`${run}/net`);
    const request = `${run}/net/pair-claim.json`;
    const response = `${run}/net/pair-response.json`;
    fs.writeAtomic(
      request,
      JSON.stringify({
        ...identity,
        claimToken: pair.claimToken,
        kind: 'miyoo',
        name: 'Miyoo Mini Flip',
        runtime: `ogm-miyoo/${runtimeInUse()}`,
      }),
    );
    try {
      const result = await net.post(`${pair.apiBase}/devices/pair/claim`, request, response, { maxtime: 20 });
      if (result.status === 'error') {
        const rejection = pairErrors.get(result.http);
        if (rejection) fs.rename(path, `${root}/pair.rejected.json`);
        fail(rejection ?? result.code ?? 'io');
        return null;
      }
      const paired = parseClaim(readJson(response), identity.deviceId, allowHttp);
      if (!paired || paired.apiBase !== pair.apiBase) {
        fail('pairing_invalid');
        return null;
      }
      fs.mkdirp(data);
      fs.writeAtomic(credentialPath, JSON.stringify(paired));
      fs.remove(path);
      return paired;
    } finally {
      fs.remove(request);
      fs.remove(response);
      fs.remove(`${response}.part`);
    }
  }

  function stagePath(item: UpdateItem): string {
    return item.kind === 'runtime' ? `${runtimes}/${item.to}` : `${staged}/${item.key}/${item.buildId}`;
  }

  function downloadPath(item: UpdateItem): string {
    return `${downloads}/${item.sha256}.ogmpak`;
  }

  function removeObsoleteDownloads(items: UpdateItem[]): void {
    const needed = new Set(items.map((item) => item.sha256));
    for (const name of fs.list(downloads)) {
      const match = /^([0-9a-f]{64})\.ogmpak(?:\.part)?$/.exec(name);
      const path = `${downloads}/${name}`;
      if (match && !needed.has(match[1]) && fs.stat(path)?.isDir === false) fs.remove(path);
    }
  }

  function retainedRuntimeVersions(): Set<string | null> {
    return new Set([
      runtimeInUse(),
      pointer(runtimes, 'current', runtimeVersion),
      pointer(runtimes, 'previous', runtimeVersion),
    ]);
  }

  function removeBadRuntimePayloads(): void {
    const retained = retainedRuntimeVersions();
    for (const version of badVersions()) {
      const dir = `${runtimes}/${version}`;
      if (!retained.has(version) && fs.stat(dir)?.isDir) fs.remove(dir, { recursive: true });
    }
  }

  function removeUnusedExtractions(
    parent: string,
    versionPattern: RegExp,
    discard: (version: string, path: string) => boolean,
  ): void {
    // The serialized update queue has no unpack request in flight here.
    for (const name of fs.list(parent)) {
      const path = `${parent}/${name}`;
      const temporary = name.endsWith('.tmp') && versionPattern.test(name.slice(0, -4));
      if ((!temporary && !versionPattern.test(name)) || !fs.stat(path)?.isDir) continue;
      if (temporary || discard(name, path)) fs.remove(path, { recursive: true });
    }
  }

  function isDeferred(minRuntime?: string): boolean {
    return !!minRuntime && compareVersions(minRuntime, runtimeInUse()) > 0;
  }

  function alreadyStaged(item: UpdateItem): boolean {
    const dir = stagePath(item);
    if (item.kind === 'runtime') {
      return jsonObject(readJson(`${dir}/.ok`, 1024))?.sha256 === item.sha256 && validRuntime(dir, item.to);
    }
    return item.buildId !== undefined && inspectStage(dir, item.key, item.buildId)?.sha256 === item.sha256;
  }

  function plan(result: Library): UpdateItem[] {
    const items: UpdateItem[] = [];
    for (const game of result.games) {
      const { slug, title, buildId, url, sha256, sizeBytes } = game;
      const dir = `${games}/${slug}`;
      const current = gameCurrent(dir);
      if (current === buildId) continue;
      const stamp = current ? jsonObject(readJson(`${dir}/${current}/game.json`, 4096)) : null;
      const item: UpdateItem = {
        kind: 'game',
        key: slug,
        title,
        buildId,
        from: typeof stamp?.version === 'string' ? stamp.version : current,
        to: game.version ?? buildId,
        url,
        sha256,
        sizeBytes,
        status: 'queued',
        receivedBytes: 0,
      };
      if (alreadyStaged(item)) {
        item.status = isDeferred(game.minRuntime) ? 'deferred' : 'staged';
        item.receivedBytes = item.sizeBytes;
      } else if (isDeferred(game.minRuntime)) {
        item.status = 'deferred';
      }
      items.push(item);
    }
    const runtime = result.runtime;
    const current = runtimeInUse();
    if (
      runtime &&
      runtime.version !== skippedRuntime &&
      compareVersions(runtime.version, current) > 0 &&
      !badVersions().includes(runtime.version)
    ) {
      const item: UpdateItem = {
        kind: 'runtime',
        key: 'runtime',
        title: 'Player',
        from: current,
        to: runtime.version,
        url: runtime.url,
        sha256: runtime.sha256,
        sizeBytes: runtime.sizeBytes,
        status: 'queued',
        receivedBytes: 0,
      };
      if (alreadyStaged(item)) {
        item.status = 'staged';
        item.receivedBytes = item.sizeBytes;
      }
      items.push(item);
    }
    return items;
  }

  function windowAfter(seconds: number): number {
    return platform.nowMs() + seconds * 1000;
  }

  async function check(): Promise<void> {
    if (!sys.net().up) {
      fail('offline');
      return;
    }
    change({ phase: 'checking', error: undefined });
    nextCheckAt = windowAfter(30);
    credential ??= await pair();
    if (!credential) return;
    const auth = credential.apiBase;
    const origin = parseHttpUrl(auth, allowHttp)?.origin;
    fs.mkdirp(`${run}/net`);
    fs.writeAtomic(`${run}/net/auth.hdr`, `Authorization: Bearer ${credential.deviceToken}\n`);
    fs.writeAtomic(`${run}/net/auth.origin`, `${origin}\n`);
    fs.mkdirp(cache);
    const path = `${cache}/library.json`;
    const result = await net.get(`${auth}/devices/me/library?target=miyoo-mini&runtime=${runtimeInUse()}`, path, {
      auth: true,
      apiBase: auth,
      maxtime: 20,
    });
    if (result.status === 'error') {
      if (result.code === 'auth') revoke();
      fail(result.code ?? 'io');
      return;
    }
    const parsed = readJson(path);
    if (!checkLibrary(parsed, allowHttp)) {
      fail('server');
      return;
    }
    const items = plan(parsed);
    removeObsoleteDownloads(items);
    removeBadRuntimePayloads();
    const retainedRuntimes = retainedRuntimeVersions();
    const current = runtimeInUse();
    const offeredRuntime = items.find((item) => item.kind === 'runtime')?.to;
    removeUnusedExtractions(
      runtimes,
      runtimeVersion,
      (version, path) =>
        !retainedRuntimes.has(version) &&
        compareVersions(version, current) > 0 &&
        (!fs.stat(`${path}/.ok`) || (offeredRuntime !== undefined && compareVersions(version, offeredRuntime) < 0)),
    );
    const offeredBuilds = new Map(parsed.games.map((game) => [game.slug, game.buildId]));
    for (const slug of fs.list(staged)) {
      const parent = `${staged}/${slug}`;
      if (!slugPattern.test(slug) || !fs.stat(parent)?.isDir) continue;
      const offeredBuild = offeredBuilds.get(slug);
      removeUnusedExtractions(
        parent,
        buildIdPattern,
        (build, path) => !fs.stat(`${path}/.ok`) || (offeredBuild !== undefined && build !== offeredBuild),
      );
    }
    library = parsed;
    nextCheckAt = windowAfter(parsed.checkAfterSec);
    change({
      items,
      phase: items.some((item) => item.status === 'staged') ? 'ready' : items.length ? 'available' : 'upToDate',
      lastCheckedAt: new Date(platform.nowMs()).toISOString(),
      account: parsed.account.displayName,
    });
    persist();
  }

  function writeGameStamp(dir: string, game: LibraryGame): boolean {
    // Match the manifest limit in the native unpacker and game loader.
    const manifest = jsonObject(readJson(`${dir}/ogmpak.json`, 1024 * 1024));
    if (manifest?.v !== 1 || manifest.slug !== game.slug || manifest.kind !== game.kind) return false;
    fs.writeAtomic(
      `${dir}/game.json`,
      JSON.stringify({
        v: 1,
        gameId: game.gameId,
        slug: game.slug,
        title: game.title,
        kind: game.kind,
        buildId: game.buildId,
        releaseId: game.releaseId,
        releaseSeq: game.releaseSeq,
        version: game.version,
        pakSha256: game.sha256,
        pakSizeBytes: game.sizeBytes,
        installedAt: new Date(platform.nowMs()).toISOString(),
      }),
    );
    return true;
  }

  function setItem(item: UpdateItem, patch: Partial<UpdateItem>): void {
    Object.assign(item, patch);
    change({});
  }

  function reusableDownloadSize(path: string, maximum: number): number | undefined {
    const info = fs.stat(path);
    if (!info || info.isDir) return undefined;
    if (info.size <= maximum) return info.size;
    fs.remove(path);
    return undefined;
  }

  async function fetchPak(item: UpdateItem, auth: Credential, file: string): Promise<UpdateErrorCode | undefined> {
    const url = parseHttpUrl(item.url, allowHttp);
    const api = parseHttpUrl(auth.apiBase, allowHttp);
    if (!url || !api) return 'server';
    const authorized = url.origin === api.origin;
    for (let attempt = 0; attempt < 2; ++attempt) {
      if (!fs.stat(file)) {
        setItem(item, { status: 'downloading', receivedBytes: net.progress(file, item.sizeBytes), error: undefined });
        const timer = setInterval(() => {
          const bytes = net.progress(file, item.sizeBytes);
          if (bytes !== item.receivedBytes) setItem(item, { receivedBytes: bytes });
        }, 250);
        try {
          const result = await net.get(url.href, file, {
            auth: authorized,
            apiBase: auth.apiBase,
            resume: true,
            maxtime: 0,
          });
          if (result.status === 'error') {
            reusableDownloadSize(`${file}.part`, item.sizeBytes);
            if (authorized && result.code === 'auth') revoke();
            return result.code ?? 'io';
          }
        } finally {
          clearInterval(timer);
        }
      }
      setItem(item, { status: 'verifying', receivedBytes: item.sizeBytes });
      if (fs.stat(file)?.size === item.sizeBytes && fs.sha256(file) === item.sha256) return undefined;
      fs.remove(file);
      fs.remove(`${file}.part`);
    }
    return 'checksum';
  }

  async function stage(item: UpdateItem, auth: Credential): Promise<UpdateErrorCode | undefined> {
    const file = downloadPath(item);
    fs.mkdirp(downloads);
    const fetchError = await fetchPak(item, auth, file);
    if (fetchError) return fetchError;
    const dir = stagePath(item);
    const game = item.kind === 'game' ? library?.games.find((entry) => entry.slug === item.key) : undefined;
    fs.mkdirp(dir.slice(0, dir.lastIndexOf('/')));
    fs.remove(dir, { recursive: true });
    const result = await net.unpak(file, dir);
    if (result.status === 'error') {
      if (result.code === 'checksum') fs.remove(file);
      return result.code ?? 'io';
    }
    if (!(game ? writeGameStamp(dir, game) : validRuntime(dir, item.to))) {
      fs.remove(file);
      fs.remove(dir, { recursive: true });
      return 'checksum';
    }
    fs.writeAtomic(`${dir}/.ok`, JSON.stringify({ sha256: item.sha256, minRuntime: game?.minRuntime }));
    if (game) {
      const parent = `${staged}/${item.key}`;
      for (const build of fs.list(parent)) {
        if (build !== item.buildId && buildIdPattern.test(build)) fs.remove(`${parent}/${build}`, { recursive: true });
      }
    }
    fs.remove(file);
    setItem(item, { status: isDeferred(game?.minRuntime) ? 'deferred' : 'staged', error: undefined });
    return undefined;
  }

  async function download(manual: boolean): Promise<void> {
    const items = state.items.filter((item) => item.status !== 'installed' && !alreadyStaged(item));
    if (!items.length || !credential) return;
    if (!sys.net().up) {
      fail('offline');
      return;
    }
    const battery = sys.battery();
    if (!manual && battery && !battery.charging && battery.percent < 20) return;
    let need = 8 * 1024 * 1024;
    const retainedRuntimes = retainedRuntimeVersions();
    for (const item of items) {
      // The free-space reading already excludes these bytes. An interrupted
      // transfer must be able to resume with the same extraction reserve.
      const file = downloadPath(item);
      const archive = reusableDownloadSize(file, item.sizeBytes);
      const partial = reusableDownloadSize(`${file}.part`, item.sizeBytes);
      const retained = archive ?? partial ?? 0;
      need += item.sizeBytes * 2.2 - retained;
      const dir = stagePath(item);
      fs.remove(`${dir}.tmp`, { recursive: true });
      // The staged payload is unusable and can take up the space needed for its replacement.
      const canDiscard = item.kind === 'game' || !retainedRuntimes.has(item.to);
      if (canDiscard && fs.stat(dir)?.isDir) fs.remove(dir, { recursive: true });
    }
    if (fs.free(root) < need) {
      fail('space');
      return;
    }
    change({ phase: 'downloading', error: undefined });
    for (const item of items) {
      if (!credential) break;
      let error: UpdateErrorCode | undefined;
      try {
        error = await stage(item, credential);
      } catch {
        error = 'io';
      }
      // A Wi-Fi reconnect should retry unfinished transfers even while the
      // last successful library response is still fresh.
      if (error === 'offline' || error === 'timeout') nextCheckAt = -Infinity;
      if (error) setItem(item, { status: 'failed', error });
    }
    if (items.some((item) => item.error === 'notfound')) {
      // A superseded artifact can disappear while the cached library is fresh.
      library = null;
      nextCheckAt = Math.min(nextCheckAt, windowAfter(30));
    }
    const failed = state.items.find((item) => item.error);
    if (state.items.some((item) => item.status === 'staged')) change({ phase: 'ready' });
    else if (failed?.error) fail(failed.error);
    else change({ phase: 'available' });
    persist();
  }

  async function checkAndDownload(): Promise<void> {
    if (platform.nowMs() < nextCheckAt) return;
    await check();
    if (settings.autoDownload !== false && (state.phase === 'available' || state.phase === 'ready'))
      await download(false);
  }

  function markHealthy(): void {
    try {
      const version = runtimeInUse();
      const marker = `${runtimes}/${version}/.ok`;
      const trial = pendingVersion() === version;
      if (pointer(runtimes, 'current', runtimeVersion) === version && (trial || fs.stat(marker))) {
        if (trial) fs.remove(pendingPath);
        // Keep the verification marker until post-trial cleanup can finish.
        const previous = pointer(runtimes, 'previous', runtimeVersion);
        for (const name of fs.list(runtimes)) {
          if (runtimeVersion.test(name) && name !== version && name !== previous && compareVersions(name, version) < 0)
            fs.remove(`${runtimes}/${name}`, { recursive: true });
        }
        const installed = installGames();
        fs.remove(marker);
        if (installed.length) {
          const latest = `Updated ${installed.join(' · ')}`;
          change({ phase: 'upToDate', notice: state.notice ? `${state.notice} · ${latest}` : latest });
        }
      }
      if (state.notice) persist();
    } catch {
      fail('io');
    }
  }

  return {
    state: snapshot,
    onChange(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    applyStagedOnStart() {
      return enqueue(() => {
        if (settings.installOnStart === false) return noRestart;
        const result = install();
        if (state.notice) persist();
        return result;
      }, noRestart);
    },
    backgroundCheck() {
      if (background) {
        // Retain a reconnect until the active request reports its result.
        backgroundRequested = true;
        return background;
      }
      backgroundRequested = false;
      background = enqueue(checkAndDownload, undefined)
        .then(() => {
          // One reconnect retry joins the queue behind any waiting install.
          if (backgroundRequested && sys.net().up) return enqueue(checkAndDownload, undefined);
        })
        .finally(() => {
          background = undefined;
        });
      return background;
    },
    updateAll() {
      return enqueue(async () => {
        const battery = sys.battery();
        if (battery && !battery.charging && battery.percent < 10) {
          fail('battery');
          return noRestart;
        }
        if (state.error?.code === 'battery') change({ error: undefined });
        if (!library && sys.net().up) await check();
        if (library && credential) await download(true);
        const phase = state.phase;
        change({ phase: 'installing' });
        const result = install();
        if (state.phase === 'installing') change({ phase });
        persist();
        return result;
      }, noRestart);
    },
    markHealthy,
  };
}
