import { constants } from 'node:fs';
import { open, readlink, realpath, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import type { Media } from './cards.ts';

const mimeExtensions: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
};
const extensions = new Set([...Object.values(mimeExtensions), '.jpeg']);
const maxBytes = (ext: string) => (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? 25 : 250) * 1024 * 1024;
const inside = (root: string, path: string) => {
  const part = relative(root, path);
  return part !== '' && part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part);
};

/** Copy only regular files inside approved roots, checking the opened descriptor for symlink swaps. */
async function localCopy(path: string, folder: string, index: number, roots: string[]): Promise<string | undefined> {
  const actual = await realpath(path);
  const ext = extname(actual).toLowerCase();
  if (!extensions.has(ext) || !roots.some((root) => inside(root, actual))) return undefined;
  const file = await open(actual, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const name = `media-${index}${ext}`;
  try {
    const stat = await file.stat();
    const opened = await readlink(`/proc/self/fd/${file.fd}`);
    if (!stat.isFile() || stat.size > maxBytes(ext) || !roots.some((root) => inside(root, opened))) return undefined;
    await pipeline(file.createReadStream({ autoClose: false }), createWriteStream(join(folder, name), { flags: 'wx' }));
    return name;
  } finally {
    await file.close();
  }
}

function githubMediaUrl(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'))
  );
}

/** PR attachments are public GitHub URLs. Refuse credentials and other hosts on every redirect. */
async function fetchAttachment(raw: string, request: typeof fetch, signal: AbortSignal): Promise<Response> {
  let url = new URL(raw);
  for (let hop = 0; hop < 4; hop++) {
    if (!githubMediaUrl(url)) throw new Error('unsupported attachment origin');
    const result = await request(url, { redirect: 'manual', signal });
    const location = result.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(result.status) || !location) return result;
    await result.body?.cancel();
    url = new URL(location, url);
  }
  throw new Error('attachment redirects exceeded');
}

async function remoteCopy(
  url: string,
  folder: string,
  index: number,
  request: typeof fetch,
): Promise<string | undefined> {
  const signal = AbortSignal.timeout(15_000);
  const response = await fetchAttachment(url, request, signal);
  const ext = mimeExtensions[response.headers.get('content-type')?.split(';')[0]?.toLowerCase() ?? ''];
  if (!response.ok || !response.body || !ext || Number(response.headers.get('content-length')) > maxBytes(ext)) {
    await response.body?.cancel();
    return undefined;
  }
  const name = `media-${index}${ext}`;
  async function* limited() {
    let bytes = 0;
    for await (const chunk of response.body!) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes(ext!)) throw new Error('attachment exceeds media limit');
      yield chunk;
    }
  }
  try {
    await pipeline(Readable.from(limited()), createWriteStream(join(folder, name), { flags: 'wx' }), { signal });
    return name;
  } catch (error) {
    await rm(join(folder, name), { force: true });
    throw error;
  }
}

/** Only the media represented in the app card are staged; individual unavailable attachments do not starve other rounds. */
export async function copyReviewMedia(items: Media[], folder: string, roots: string[], request = fetch) {
  const entries = await Promise.all(
    items.slice(0, 12).map(async (item, index) => {
      try {
        const file = isAbsolute(item.src)
          ? await localCopy(item.src, folder, index, roots)
          : await remoteCopy(item.src, folder, index, request);
        return file
          ? { file, label: `${item.kind === 'img' ? 'Still' : item.kind === 'video' ? 'Clip' : 'Audio'} ${index + 1}` }
          : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  return entries.filter((item) => item !== undefined);
}
