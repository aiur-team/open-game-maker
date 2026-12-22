import { packedBody } from './packed-body.js';

/** What the app gets for one file the games host answered: an attachment, never a page or script of the app's origin. */
export async function artifactResponse(
  response: Response,
  extension: string,
  acceptEncoding: string | undefined,
): Promise<Response> {
  const output = new Headers({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    // The sibling app reads these bytes through credentialed CORS. Disallow no-cors embeddings.
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  const assetType = response.headers.get('content-type');
  if (assetType && assetType.length <= 256 && /^[\x20-\x7e]+$/u.test(assetType))
    output.set('X-OGM-Asset-Content-Type', assetType);
  const transformed = response.headers.get('x-ogm-transformed-integrity');
  if (response.status === 200 || response.status === 206) {
    const valid =
      transformed === 'identity' ||
      transformed === 'unverifiable' ||
      (response.status === 200 &&
        typeof transformed === 'string' &&
        /^sha256-[A-Za-z0-9+/]{43}= sha384-[A-Za-z0-9+/]{64} sha512-[A-Za-z0-9+/]{86}==;sha256-[A-Za-z0-9+/]{43}=$/u.test(
          transformed,
        ));
    if (!valid) {
      await response.body?.cancel();
      return new Response('Asset unavailable', {
        status: 502,
        headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'no-store' },
      });
    }
    output.set('X-OGM-Transformed-Integrity', transformed!);
  }
  for (const name of ['content-range', 'accept-ranges']) {
    const value = response.headers.get(name);
    if (value) output.set(name, value);
  }
  if (!response.headers.has('content-encoding')) {
    const length = response.headers.get('content-length');
    if (length) output.set('content-length', length);
  }
  const packed =
    response.status === 200 && response.body ? packedBody(response.body, extension, acceptEncoding) : undefined;
  if (!packed) return new Response(response.body, { status: response.status, headers: output });
  output.set('Content-Encoding', packed.encoding);
  output.append('Vary', 'Accept-Encoding');
  output.delete('content-length');
  return new Response(packed.body, { status: response.status, headers: output });
}
