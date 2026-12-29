// One static file from the staged preview (#3033): an ETag so a kept browser cache revalidates with a 304, and gzip for
// text, as Netlify does. There is no Last-Modified: with it, a browser may reuse a file that has no Cache-Control
// without asking, which would show an old build after a deploy.
import { createReadStream, statSync } from 'node:fs';
import { pipeline } from 'node:stream';
import { createGzip } from 'node:zlib';

/** `/assets/<name>-<hash>.<ext>`: the name changes with the content. */
export const HASHED_ASSET = /^\/assets\/[\w.-]+-[\w-]{8}\.[\w.]+$/u;
const COMPRESSIBLE = /^(?:text\/|application\/(?:json|manifest\+json|wasm)|image\/svg\+xml)/u;
const GZIP_MIN_BYTES = 1024;

export const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.glb': 'model/gltf-binary',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

export function sendStatic(req, res, { file, path, status, headers }) {
  let stat;
  try {
    stat = statSync(file);
  } catch {
    // The publisher can remove an old build between the lookup and this read.
    return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found\n');
  }
  if (status === 200 && headers['cache-control'] !== 'no-store') {
    // Staging gives every file a new time. A hashed name already identifies its content, so it keeps its tag.
    const version = HASHED_ASSET.test(path) ? 'h' : Math.floor(stat.mtimeMs).toString(16);
    headers.etag = `W/"${stat.size.toString(16)}-${version}"`;
  }
  const gzip = stat.size >= GZIP_MIN_BYTES && COMPRESSIBLE.test(headers['content-type']);
  if (gzip) headers.vary = 'Accept-Encoding';
  if (headers.etag && req.headers['if-none-match'] === headers.etag) return void res.writeHead(304, headers).end();
  const encode = gzip && /\bgzip\b/u.test(String(req.headers['accept-encoding'] ?? ''));
  if (encode) headers['content-encoding'] = 'gzip';
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return void res.end();
  const body = createReadStream(file);
  // A failed read must cut the response short, not end it as a complete file.
  const done = (error) => error && res.destroy();
  if (encode) pipeline(body, createGzip(), res, done);
  else pipeline(body, res, done);
}
