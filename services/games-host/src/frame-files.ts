import { AUDIO_OUTPUT, AUDIO_OUTPUT_FILE } from './audio-output.js';
import { ENTRY_AUDIO, ENTRY_AUDIO_FILE } from './entry-audio.js';
import { FRAME_OBSERVER, FRAME_OBSERVER_FILE, observeFrameHtml } from './frame-observer.js';
import { bootstrapPreviewHtml, PREVIEW_BOOTSTRAP, PREVIEW_BOOTSTRAP_FILE } from './preview-bootstrap.js';
import { scopeLegacyAssets } from './root-references.js';
import { transformedIntegrity } from './text-scan.js';

export type FrameFile = { path: string; bytes: Buffer; integrity?: string };

/**
 * What an authenticated frame gets from this host that is not the build's own file: the host's scripts, and each of
 * the build's `texts` (by path) that serveGame rewrites, with the proof that ties it to the original bytes. Publish
 * stores these on the CDN (#3324), where nothing rewrites a file.
 */
export function frameFiles(gameId: string, buildId: string, texts: ReadonlyMap<string, Buffer>): FrameFile[] {
  const files: FrameFile[] = Object.entries({
    [FRAME_OBSERVER_FILE]: FRAME_OBSERVER,
    [ENTRY_AUDIO_FILE]: ENTRY_AUDIO,
    [AUDIO_OUTPUT_FILE]: AUDIO_OUTPUT,
    [PREVIEW_BOOTSTRAP_FILE]: PREVIEW_BOOTSTRAP,
  }).map(([path, source]) => ({ path, bytes: Buffer.from(source) }));
  for (const [path, bytes] of texts) {
    const text = bytes.toString('utf8');
    const add = (name: string, value: string) => {
      const served = scopeLegacyAssets(value, gameId, buildId, path, undefined, path.endsWith('.css'));
      if (served !== text)
        files.push({ path: name, bytes: Buffer.from(served), integrity: transformedIntegrity(bytes, served) });
    };
    if (path !== 'index.html') {
      add(path, text);
      continue;
    }
    // The queries documentEntry (packages/host) sends, in its order.
    const html = bootstrapPreviewHtml(text);
    add(path, html);
    add(`${path}?frameObserver=2`, observeFrameHtml(html, true));
    add(`${path}?frameObserver=2&entryAudio=hold`, observeFrameHtml(html, true, true));
  }
  return files;
}
