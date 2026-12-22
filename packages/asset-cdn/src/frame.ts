import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

import { CdnPublishError, entryKey, firstReadable, referencedObjects, type PlanEntry } from './publish.js';
import type { CdnTarget } from './target.js';

/**
 * The prod game frame from the CDN (#3324). The runtime and the entry document are content-addressed objects; a small
 * per-build ref tells the games Worker which file list, entry and runtime a build uses.
 */
export type BuildRef = {
  version: 1;
  gameId: string;
  buildId: string;
  manifest: string;
  files: string;
  entry: string;
  runtime: string;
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

/**
 * The static entry document. The URL path names the build (`/g/<game>/<build>/index.html`); the fragment carries the
 * parent's proof and origin, so neither reaches a server or a log. The Worker adds the CSP and frame-ancestors.
 */
export function frameEntryHtml(runtimeSha256: string, integrity: string): string {
  const script = `(() => {
  document.currentScript.remove();
  document.getElementById('ogm-frame-runtime').remove();
  const runtime = globalThis.OGMFrameRuntime;
  globalThis.OGMFrameRuntime = undefined;
  if (globalThis.OGMFrameRuntime !== undefined) return;
  Reflect.deleteProperty(globalThis, 'OGMFrameRuntime');
  if (!runtime || typeof runtime.startFrameRuntime !== 'function') return;
  const start = runtime.startFrameRuntime;
  const fragment = new URLSearchParams(location.hash.slice(1));
  const proof = fragment.get('proof');
  const origin = fragment.get('origin');
  const parts = location.pathname.split('/');
  const gameId = parts[2];
  const buildId = parts[3];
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
    const closePort = port.close.bind(port);
    const postMessage = port.postMessage.bind(port);
    let live = true;
    const close = () => { live = false; closePort(); };
    try {
      window.addEventListener('pagehide', (event) => { if (!event.persisted) close(); });
      postMessage({ type: 'ogm.asset.ready', proof });
      queueMicrotask(() => {
        if (!live) return;
        try {
          Promise.resolve(start({ port, gameId, buildId, rootUrl: new URL('.', location.href).href, nonce: 'unused',
            appOrigin: origin })).catch(close);
        } catch { close(); }
      });
    } catch { close(); }
  }
  window.addEventListener('message', initialize);
})();`;
  return `<!doctype html><meta charset="utf-8"><script id="ogm-frame-runtime" src="/frame-runtime/${runtimeSha256}.js" integrity="${integrity}" crossorigin="anonymous"></script><script>${script}</script>`;
}

type FrameObject = { key: string; bytes: Buffer };

/** The runtime `<sha256>.runtime`, one download for every game, and the entry `<sha256>.html` that pins it by hash. */
export function frameObjects(runtimeSource: string): { runtime: FrameObject; entry: FrameObject } {
  const runtimeBytes = Buffer.from(runtimeSource, 'utf8');
  const digest = sha256(runtimeBytes);
  const runtime = { key: `${digest.toString('hex')}.runtime`, bytes: runtimeBytes };
  const entryBytes = Buffer.from(frameEntryHtml(digest.toString('hex'), `sha256-${digest.toString('base64')}`), 'utf8');
  return { runtime, entry: { key: `${sha256(entryBytes).toString('hex')}.html`, bytes: entryBytes } };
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

/** `<sha256>.<ext>` as a card shows it (#3723), and the name it has in the store: never the name of a game's file. */
export const cardKey = (name: string) => name.replace('.', '.card');

/** Uploads what a card shows and returns each file's name. The games Worker serves them below `/card/`. */
export async function publishCardFiles(target: CdnTarget, buildRoot: string, files: readonly CardFile[]) {
  const named = files.map(({ bytes, extension }) => ({
    name: `${sha256(bytes).toString('hex')}.${extension}`,
    bytes,
  }));
  await Promise.all(named.map(({ name, bytes }) => putVerified(target, { key: cardKey(name), bytes })));
  await keepWithBuild(
    buildRoot,
    named.map(({ name }) => cardKey(name)),
  );
  return named.map(({ name }) => name);
}
export type CardFile = { bytes: Buffer; extension: string };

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

/**
 * Uploads everything a frame needs besides the build's own objects: the runtime, the entry, the cache plan, the files
 * `frameFiles` rewrites or adds, the list that says which object answers which path, and last the build's ref.
 */
export async function publishFrameObjects(
  target: CdnTarget,
  buildRoot: string,
  build: {
    gameId: string;
    buildId: string;
    manifest: string;
    runtimeSource: string;
    sharedRoot?: string;
    frameFiles: (gameId: string, buildId: string, texts: ReadonlyMap<string, Buffer>) => FrameFile[];
  },
): Promise<BuildRef & { key: string }> {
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
  const frame = frameObjects(build.runtimeSource);
  const objects = [frame.runtime, frame.entry];
  for (const { path, bytes, integrity } of [
    { path: PLAN, bytes: plan },
    ...build.frameFiles(build.gameId, build.buildId, texts),
  ] as FrameFile[]) {
    const key = `${sha256(bytes).toString('hex')}${posix.extname(path.split('?')[0]!)}`;
    files[path] = { key, bytes: bytes.length, ...(integrity ? { integrity } : {}) };
    objects.push({ key, bytes });
  }
  const listBytes = Buffer.from(`${JSON.stringify({ version: 1, files } satisfies FrameList)}\n`);
  const list = { key: `${sha256(listBytes).toString('hex')}.json`, bytes: listBytes };
  objects.push(list);
  await Promise.all(objects.map((object) => putVerified(target, object)));
  const ref: BuildRef = {
    version: 1,
    gameId: build.gameId,
    buildId: build.buildId,
    manifest: build.manifest,
    files: list.key,
    entry: frame.entry.key,
    runtime: frame.runtime.key,
  };
  const key = buildRefKey(build.gameId, build.buildId);
  await putVerified(target, { key, bytes: Buffer.from(`${JSON.stringify(ref)}\n`) });
  await keepWithBuild(buildRoot, [key, ...objects.map((object) => object.key)]);
  return { ...ref, key };
}
