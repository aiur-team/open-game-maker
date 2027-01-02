import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join, posix } from 'node:path';

import {
  CdnPublishError,
  entryKey,
  firstReadable,
  referencedObjects,
  uploadAndVerify,
  type PlanEntry,
} from './publish.js';
import type { CdnTarget } from './target.js';

/**
 * The prod game frame from the CDN (#3324). The runtime and the entry document are content-addressed objects; a small
 * per-build ref tells the games Worker which file list and entry a build uses.
 */
export type BuildRef = {
  version: 1;
  gameId: string;
  buildId: string;
  manifest: string;
  files: string;
  entry: string;
};

/** What the store holds for each path a frame may ask for. `integrity` ties a rewritten file to the build's own bytes. */
export type FrameList = { version: 1; files: Record<string, { key: string; bytes: number; integrity?: string }> };

/** A file a frame gets that is not the build's own (services/games-host/src/frame-files.ts). */
export type FrameFile = { path: string; bytes: Buffer; integrity?: string };

/**
 * Where a build records the frame keys it uses, one per line; GC keeps them while the build is kept. A second upload
 * adds to them: a device keeps a build's file list for a year.
 */
export const FRAME_FILE = '.ogm-cdn-frame';

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest();

/** The ref's key: `<sha256("ogm-build-ref\n<game>\n<build>")>.ref`. The Worker derives the same name from the URL. */
export function buildRefKey(gameId: string, buildId: string): string {
  return `${sha256(`ogm-build-ref\n${gameId}\n${buildId}`).toString('hex')}.ref`;
}

/** The path a frame's entry asks for the runtime by. */
const RUNTIME = '__ogm_frame_runtime.js';

/**
 * The static entry document. The URL path names the build (`/g/<game>/<build>/index.html`); the fragment carries the
 * parent's proof and origin, so neither reaches a server or a log. The Worker adds the CSP and frame-ancestors. The
 * runtime comes through the app, which keeps it on the device: Chromium keeps no script that a frame without an origin
 * loads by itself. The entry runs it only when it is the one with the pinned hash.
 */
export function frameEntryHtml(runtimeSha256: string): string {
  const script = `(() => {
  document.currentScript.remove();
  const fragment = new URLSearchParams(location.hash.slice(1));
  const proof = fragment.get('proof');
  const origin = fragment.get('origin');
  const [, , gameId, buildId] = location.pathname.split('/');
  if (!/^[0-9a-f]{32}$/.test(proof ?? '') || !origin || !/^[A-Za-z0-9_-]+$/.test(gameId ?? '') ||
      !/^[A-Za-z0-9_-]+$/.test(buildId ?? '')) return;
  const query = new URLSearchParams(location.search);
  query.delete('t');
  try { history.replaceState(null, '', location.pathname + '?' + query); } catch {}
  let initialized = false;
  function initialize(event) {
    if (initialized || !event.isTrusted || event.source !== window.parent || event.origin !== origin ||
        event.data?.type !== 'ogm.asset.init' || event.ports.length !== 1) return;
    initialized = true;
    window.removeEventListener('message', initialize);
    const port = event.ports[0];
    let live = true;
    const close = () => { live = false; port.close(); };
    /* The app starts the game again at once, instead of after a long silence. */
    const fail = () => {
      if (live) window.parent.postMessage({ type: 'ogm.asset.failed' }, origin);
      close();
    };
    window.addEventListener('pagehide', (event) => { if (!event.persisted) close(); });
    port.onmessage = async ({ data }) => {
      if (data?.type === 'closed') return close();
      if (data?.id !== 'runtime' || data.type) return;
      try {
        if (data.status !== 200) return fail();
        port.postMessage({ ack: 'runtime', nonce: data.nonce });
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data.body));
        if (Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') !== '${runtimeSha256}') return fail();
        const script = document.createElement('script');
        script.textContent = new TextDecoder('utf-8', { fatal: true }).decode(data.body);
        document.head.append(script);
        script.remove();
        const runtime = globalThis.OGMFrameRuntime;
        globalThis.OGMFrameRuntime = undefined;
        if (globalThis.OGMFrameRuntime !== undefined) return close();
        Reflect.deleteProperty(globalThis, 'OGMFrameRuntime');
        if (live) await runtime.startFrameRuntime({ port, gameId, buildId, rootUrl: new URL('.', location.href).href,
          nonce: 'unused', appOrigin: origin });
      } catch { fail(); }
    };
    port.postMessage({ type: 'ogm.asset.ready', proof });
    port.postMessage({ id: 'runtime', path: '${RUNTIME}', limit: 8 * 1024 * 1024, method: 'GET' });
  }
  window.addEventListener('message', initialize);
})();`;
  return `<!doctype html><meta charset="utf-8"><script>${script}</script>`;
}

type FrameObject = { key: string; bytes: Buffer };

/** The runtime `<sha256>.js`, one file for every game, and the entry `<sha256>.html` that pins it by hash. */
export function frameObjects(runtimeSource: string): { runtime: FrameObject; entry: FrameObject } {
  const runtime = Buffer.from(runtimeSource, 'utf8');
  const hash = sha256(runtime).toString('hex');
  const entry = Buffer.from(frameEntryHtml(hash), 'utf8');
  return {
    runtime: { key: `${hash}.js`, bytes: runtime },
    entry: { key: `${sha256(entry).toString('hex')}.html`, bytes: entry },
  };
}

/** Adds to the keys that this build keeps in the store. */
async function keepWithBuild(buildRoot: string, keys: readonly string[]): Promise<void> {
  const before = await readFile(join(buildRoot, FRAME_FILE), 'utf8').catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  });
  const all = new Set([...keys, ...before.split('\n').filter(Boolean)]);
  await writeFile(join(buildRoot, FRAME_FILE), `${[...all].join('\n')}\n`);
}

/** Uploads what a game's card shows (#3723), unless the store has it from the build, and returns the keys. */
export async function publishCardFiles(target: CdnTarget, buildRoot: string, files: readonly string[]) {
  const objects = await Promise.all(
    files.map(async (file) => {
      const bytes = await readFile(file);
      const hash = sha256(bytes).toString('hex');
      return { key: `${hash}${extname(file)}`, sha256: hash, bytes: bytes.length, files: [file] };
    }),
  );
  await uploadAndVerify(target, objects);
  const keys = objects.map(({ key }) => key);
  await keepWithBuild(buildRoot, keys);
  return keys;
}

async function putVerified(target: CdnTarget, { key, bytes }: FrameObject): Promise<void> {
  const hash = sha256(bytes).toString('hex');
  const present = async () => {
    try {
      const head = await target.head(key);
      return head !== null && head.bytes === bytes.length && head.sha256.toLowerCase() === hash;
    } catch {
      throw new CdnPublishError('head_failed', key);
    }
  };
  if (await present()) return;
  await target.put(key, bytes).catch(() => {
    throw new CdnPublishError('upload_failed', key);
  });
  if (!(await present())) throw new CdnPublishError('head_mismatch', key);
}

/** The paths a frame asks for a plan entry by: its file in the build, its `a/<sha256>.<ext>` address, or both. */
function framePaths(entry: PlanEntry): string[] {
  const { named, path } = entryKey(entry);
  const file =
    entry.sourcePath || !named ? posix.normalize(path).split('/').map(encodeURIComponent).join('/') : undefined;
  return [...(file ? [file] : []), ...(named ? [`a/${named[0]}`] : [])];
}

const REWRITABLE = /\.(?:html|js|mjs|css|json|svg)$/u;
const PLAN = 'assets/cache-plan.json';

type FrameBuild = {
  gameId: string;
  buildId: string;
  runtimeSource: string;
  sharedRoot?: string;
  frameFiles: (gameId: string, buildId: string, texts: ReadonlyMap<string, Buffer>) => FrameFile[];
};

/** Which object answers each path of a build, the objects that are not the build's own, and the build's plan. */
async function frameList(buildRoot: string, build: FrameBuild) {
  const plan = await readFile(join(buildRoot, PLAN));
  const { entries } = JSON.parse(plan.toString('utf8')) as { entries: PlanEntry[] };
  const stored = new Map(referencedObjects(entries, buildRoot, build.sharedRoot).map((object) => [object.key, object]));
  const files: FrameList['files'] = {};
  const texts = new Map<string, Buffer>();
  for (const entry of entries) {
    const { key } = entryKey(entry);
    for (const path of framePaths(entry)) {
      files[path] = { key, bytes: entry.bytes };
      if (!REWRITABLE.test(path)) continue;
      const bytes = await firstReadable(stored.get(key)!.files);
      if (!bytes) throw new CdnPublishError('object_file_missing', key);
      texts.set(path, bytes);
    }
  }
  const { runtime, entry } = frameObjects(build.runtimeSource);
  const objects = [entry];
  for (const { path, bytes, integrity } of [
    { path: PLAN, bytes: plan },
    { path: RUNTIME, bytes: runtime.bytes },
    ...build.frameFiles(build.gameId, build.buildId, texts),
  ] as FrameFile[]) {
    const key = `${sha256(bytes).toString('hex')}${posix.extname(path.split('?')[0]!)}`;
    files[path] = { key, bytes: bytes.length, ...(integrity ? { integrity } : {}) };
    objects.push({ key, bytes });
  }
  return { files, objects, entry, entries, stored };
}

/** A file list's exact bytes: its hash is its name. */
const listBytes = (files: FrameList['files']) =>
  Buffer.from(`${JSON.stringify({ version: 1, files } satisfies FrameList)}\n`);

/**
 * What the games Worker answers for a build, straight from the build's folder, for one that was never uploaded (#4795).
 * `read` gives only what the build's own list names.
 */
export async function localFrame(buildRoot: string, build: FrameBuild) {
  const { files, objects, entry, stored } = await frameList(buildRoot, build);
  const list = listBytes(files);
  const made = new Map(objects.filter((object) => object !== entry).map(({ key, bytes }) => [key, bytes]));
  return {
    entry: entry.bytes,
    list,
    listHash: sha256(list).toString('hex'),
    read: async (key: string): Promise<Buffer | null> =>
      made.get(key) ?? (stored.has(key) ? firstReadable(stored.get(key)!.files) : null),
  };
}

/** What a device that holds one version of a game downloads for the next one. */
export type UpdateReport = {
  files: number;
  bytes: number;
  newFiles: number;
  newBytes: number;
  /** Files that did not change, but are served as other bytes than before: the device would download them again. */
  again: string[];
};

/**
 * A device keeps every file by its hash (packages/host/src/asset-cas.ts), so an update costs only hashes it does not
 * hold. This compares the versions as they are served, and names each unchanged file that would still cost a download.
 */
export async function updateReport(
  previous: { root: string; build: FrameBuild },
  next: { root: string; build: FrameBuild },
): Promise<UpdateReport> {
  const [before, after] = await Promise.all([previous, next].map(({ root, build }) => frameList(root, build)));
  const held = new Set(Object.values(before!.files).map(({ key }) => key));
  const served = new Map(Object.values(after!.files).map(({ key, bytes }) => [key, bytes]));
  const fresh = [...served].filter(([key]) => !held.has(key));
  const hashes = new Set(before!.entries.map((entry) => entry.sha256));
  const again = after!.entries
    .filter((entry) => hashes.has(entry.sha256))
    .flatMap((entry) => framePaths(entry).filter((path) => !held.has(after!.files[path]!.key)));
  const sum = (sizes: Iterable<number>) => [...sizes].reduce((total, size) => total + size, 0);
  return {
    files: served.size,
    bytes: sum(served.values()),
    newFiles: fresh.length,
    newBytes: sum(fresh.map(([, bytes]) => bytes)),
    again: [...new Set(again)].sort(),
  };
}

/**
 * Uploads everything a frame needs besides the build's own objects: the runtime, the entry, the cache plan, the files
 * `frameFiles` rewrites or adds, the list that says which object answers which path, and last the build's ref.
 */
export async function publishFrameObjects(
  target: CdnTarget,
  buildRoot: string,
  build: FrameBuild & { manifest: string },
): Promise<BuildRef & { key: string }> {
  const { files, objects, entry } = await frameList(buildRoot, build);
  const bytes = listBytes(files);
  const list = { key: `${sha256(bytes).toString('hex')}.json`, bytes };
  objects.push(list);
  await Promise.all(objects.map((object) => putVerified(target, object)));
  const ref: BuildRef = {
    version: 1,
    gameId: build.gameId,
    buildId: build.buildId,
    manifest: build.manifest,
    files: list.key,
    entry: entry.key,
  };
  const key = buildRefKey(build.gameId, build.buildId);
  await putVerified(target, { key, bytes: Buffer.from(`${JSON.stringify(ref)}\n`) });
  await keepWithBuild(buildRoot, [key, ...objects.map((object) => object.key)]);
  return { ...ref, key };
}
