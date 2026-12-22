import { constants, createBrotliCompress, createGzip } from 'node:zlib';
import { Duplex } from 'node:stream';

/** Game code, data and uncompressed fonts. Pictures, sound and models are already packed. */
const PACKABLE = new Set(['.css', '.data', '.efk', '.html', '.js', '.json', '.mjs', '.otf', '.svg', '.ttf', '.wasm']);

function accepts(header: string | undefined, encoding: 'br' | 'gzip'): boolean {
  return (header ?? '').split(',').some((item) => {
    const [name, ...parameters] = item.split(';').map((part) => part.trim().toLowerCase());
    return name === encoding && !parameters.some((parameter) => /^q=0(?:\.0*)?$/u.test(parameter));
  });
}

/**
 * Game files travel as `application/octet-stream`, which no proxy on the way compresses, so the API does it: a game's
 * script is a third of its size on the wire. The browser unpacks it before the frame's broker checks its hash.
 */
export function packedBody(
  body: ReadableStream<Uint8Array>,
  extension: string,
  acceptEncoding: string | undefined,
): { body: ReadableStream<Uint8Array>; encoding: 'br' | 'gzip' } | undefined {
  if (!PACKABLE.has(extension.toLowerCase())) return undefined;
  const encoding = accepts(acceptEncoding, 'br') ? 'br' : accepts(acceptEncoding, 'gzip') ? 'gzip' : undefined;
  if (!encoding) return undefined;
  // Brotli's default quality takes tens of seconds on a large script; 5 takes a fraction of one (as the games host).
  const packer =
    encoding === 'br'
      ? createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
      : createGzip({ level: 6 });
  const { readable, writable } = Duplex.toWeb(packer) as unknown as ReadableWritablePair<Uint8Array, Uint8Array>;
  return { body: body.pipeThrough({ readable, writable }), encoding };
}
