import { pipeline, Readable } from 'node:stream';
import { createGzip } from 'node:zlib';

import type { SourceManifest } from '@ogm/contracts';
import { Header } from 'tar';

const BLOCK = 512;
/** A reader that stops reading must not hold a game in memory for good. */
const READ_MS = 15 * 60_000;

function* entry(path: string, bytes: Buffer): Generator<Buffer> {
  const header = new Header({
    path,
    mode: 0o644,
    uid: 0,
    gid: 0,
    size: bytes.length,
    mtime: new Date(0),
    type: 'File',
  });
  const block = Buffer.alloc(BLOCK);
  header.encode(block);
  yield block;
  yield bytes;
  yield Buffer.alloc((BLOCK - (bytes.length % BLOCK)) % BLOCK);
}

/**
 * `source.json`, then each content once under its git id, so no path of a game is ever a path in the archive. `done` is
 * called once, when the archive has been read or given up.
 */
export function sourceArchive(
  manifest: SourceManifest,
  contents: ReadonlyMap<string, Buffer>,
  done: () => void,
): ReadableStream {
  function* parts() {
    yield* entry('source.json', Buffer.from(JSON.stringify(manifest)));
    for (const [sha, bytes] of contents) yield* entry(sha, bytes);
    yield Buffer.alloc(2 * BLOCK);
  }
  const gzip = createGzip();
  const timer = setTimeout(() => gzip.destroy(new Error('the source was not read in time')), READ_MS);
  gzip.once('close', () => {
    clearTimeout(timer);
    done();
  });
  pipeline(Readable.from(parts(), { objectMode: false }), gzip, () => {});
  return Readable.toWeb(gzip) as ReadableStream;
}
