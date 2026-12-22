import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';

import { byteRange } from '@ogm/blob-store';

/** A media file on disk, already confined to the assets root by the route that resolved it. */
export type MediaFile = { path: string; bytes: number; mime: string };

/**
 * Streams a media file with `Accept-Ranges: bytes`: a whole file for 200, the requested slice for 206, or a 416 that
 * names the total when the range cannot be satisfied. A phone starts playing before the whole file arrives.
 */
export function streamMedia(file: MediaFile, requested: string | undefined): Response {
  const headers: Record<string, string> = {
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=300',
    'Content-Type': file.mime,
  };
  const body = (start?: number, end?: number) =>
    Readable.toWeb(createReadStream(file.path, { start, end })) as ReadableStream;
  if (!requested) {
    headers['Content-Length'] = String(file.bytes);
    return new Response(body(), { status: 200, headers });
  }
  const range = byteRange(requested, file.bytes);
  if (!range) {
    headers['Content-Range'] = `bytes */${file.bytes}`;
    return new Response(null, { status: 416, headers });
  }
  headers['Content-Length'] = String(range.end - range.start + 1);
  headers['Content-Range'] = `bytes ${range.start}-${range.end}/${file.bytes}`;
  return new Response(body(range.start, range.end), { status: 206, headers });
}
