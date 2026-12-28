/** Files of a local build, answered as the games host answers them. */
import { readFileSync } from 'node:fs';
import { captureUrlFile } from '../../../apps/web/e2e/support/shell-capture-files';
import { AUDIO_OUTPUT, AUDIO_OUTPUT_FILE } from '../../../services/games-host/src/audio-output';
import { ENTRY_AUDIO, ENTRY_AUDIO_FILE } from '../../../services/games-host/src/entry-audio';
import { FRAME_OBSERVER, FRAME_OBSERVER_FILE, observeFrameHtml } from '../../../services/games-host/src/frame-observer';
import { mimeForPath } from '../../../services/games-host/src/mime';

const FRAME_SCRIPTS: Record<string, string> = {
  [AUDIO_OUTPUT_FILE]: AUDIO_OUTPUT,
  [ENTRY_AUDIO_FILE]: ENTRY_AUDIO,
  [FRAME_OBSERVER_FILE]: FRAME_OBSERVER,
};

/**
 * One file of a local build as the games host serves it: a page the app asks for with `frameObserver=2` loads the
 * host's own scripts first. They give a game its keys back after the app's text box or menu had them.
 */
export function localBuildFile(
  dist: string,
  name: string,
  query: URLSearchParams,
): { type: string; bytes: Buffer } | null {
  const script = FRAME_SCRIPTS[name];
  if (script) return { type: 'text/javascript; charset=utf-8', bytes: Buffer.from(script) };
  const file = captureUrlFile(dist, name);
  if (!file) return null;
  const bytes = readFileSync(file);
  if (name !== 'index.html' || query.get('frameObserver') !== '2') return { type: mimeForPath(file), bytes };
  const html = observeFrameHtml(bytes.toString('utf8'), true, query.get('entryAudio') === 'hold');
  return { type: mimeForPath(file), bytes: Buffer.from(html) };
}

/** Model games-host single-byte-range behavior for locally captured files. */
export function localAssetResponse(
  bytes: Buffer,
  type: string,
  method: string,
  range?: string,
): {
  status: number;
  headers: Record<string, string>;
  body: Buffer | string;
} {
  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'x-ogm-asset-content-type': type,
    'x-ogm-transformed-integrity': 'identity',
    'content-length': String(bytes.length),
  };
  if (type === 'video/mp4') {
    headers['accept-ranges'] = 'bytes';
    const match = method === 'GET' && range ? /^bytes=(\d*)-(\d*)$/u.exec(range) : null;
    if (match && (match[1] || match[2])) {
      const suffix = !match[1];
      const start = suffix ? Math.max(0, bytes.length - Number(match[2])) : Number(match[1]);
      const end = suffix || !match[2] ? bytes.length - 1 : Math.min(Number(match[2]), bytes.length - 1);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= bytes.length) {
        headers['content-range'] = `bytes */${bytes.length}`;
        delete headers['content-length'];
        return { status: 416, headers, body: '' };
      }
      headers['content-range'] = `bytes ${start}-${end}/${bytes.length}`;
      headers['content-length'] = String(end - start + 1);
      return { status: 206, headers, body: bytes.subarray(start, end + 1) };
    }
  }
  return { status: 200, headers, body: method === 'HEAD' ? '' : bytes };
}
