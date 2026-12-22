import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CdnPublishError } from './publish.js';
import type { CdnTarget } from './target.js';

/**
 * The prod game frame from the CDN (#3324). The runtime and the entry document are content-addressed objects; a small
 * per-build ref tells the games Worker which manifest, entry and runtime a build uses and whether anyone may play it.
 */
export type BuildRef = {
  version: 1;
  gameId: string;
  buildId: string;
  manifest: string;
  entry?: string;
  runtime?: string;
  public: boolean;
};

/** Where a build records the frame keys it uses, one per line; GC keeps them while the build is kept. */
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
export function frameEntryHtml(runtimeKey: string, integrity: string): string {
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
  try { history.replaceState(null, '', location.pathname + location.search); } catch {}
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
  // Tells the app that this page arrived, before the browser starts on the runtime: that can take over 30 s (#3767).
  const arrived = `<script>document.currentScript.remove();window.parent.postMessage({type:'ogm.frame.page'},'*');</script>`;
  return `<!doctype html><meta charset="utf-8">${arrived}<script id="ogm-frame-runtime" src="${runtimeKey}" integrity="${integrity}" crossorigin="anonymous"></script><script>${script}</script>`;
}

type FrameObject = { key: string; bytes: Buffer };

/** The runtime `<sha256>.js` and the entry `<sha256>.html` that pins it by hash. */
export function frameObjects(runtimeSource: string): { runtime: FrameObject; entry: FrameObject } {
  const runtimeBytes = Buffer.from(runtimeSource, 'utf8');
  const digest = sha256(runtimeBytes);
  const runtime = { key: `${digest.toString('hex')}.js`, bytes: runtimeBytes };
  const entryBytes = Buffer.from(frameEntryHtml(runtime.key, `sha256-${digest.toString('base64')}`), 'utf8');
  return { runtime, entry: { key: `${sha256(entryBytes).toString('hex')}.html`, bytes: entryBytes } };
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

/**
 * Uploads the frame runtime and entry (when the runtime is known) and the build's ref, after its manifest. Without a
 * runtime the ref still names the manifest, and the Worker refuses the entry until a later publish adds one.
 */
export async function publishFrameObjects(
  target: CdnTarget,
  buildRoot: string,
  build: { gameId: string; buildId: string; manifest: string; public: boolean; runtimeSource?: string },
): Promise<BuildRef & { key: string }> {
  const frame = build.runtimeSource ? frameObjects(build.runtimeSource) : undefined;
  if (frame) {
    await putVerified(target, frame.runtime);
    await putVerified(target, frame.entry);
  }
  const ref: BuildRef = {
    version: 1,
    gameId: build.gameId,
    buildId: build.buildId,
    manifest: build.manifest,
    ...(frame ? { entry: frame.entry.key, runtime: frame.runtime.key } : {}),
    public: build.public,
  };
  const key = buildRefKey(build.gameId, build.buildId);
  await putVerified(target, { key, bytes: Buffer.from(`${JSON.stringify(ref)}\n`) });
  const keys = [key, ...(frame ? [frame.entry.key, frame.runtime.key] : [])];
  await writeFile(join(buildRoot, FRAME_FILE), `${keys.join('\n')}\n`);
  return { ...ref, key };
}
