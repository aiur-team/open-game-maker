import { streamMedia } from '../catalog/byte-range.js';

type DeviceFile = { path: string; bytes: number; sha256: string };
export const libraryCacheControl = 'private, max-age=0';

export function matchesIfNoneMatch(request: Request, etag: string): boolean {
  const opaqueTag = etag.replace(/^W\//u, '');
  return (
    request.headers
      .get('if-none-match')
      ?.split(',')
      .some((entry) => {
        const candidate = entry.trim();
        return candidate === '*' || candidate.replace(/^W\//u, '') === opaqueTag;
      }) ?? false
  );
}

/** Serve an authorized file using the digest stored with its immutable artifact. */
export function fileResponse(request: Request, file: DeviceFile): Response {
  const etag = `"${file.sha256}"`;
  const headers = {
    'Cache-Control': libraryCacheControl,
    'Accept-Ranges': 'bytes',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  };
  if (matchesIfNoneMatch(request, etag)) return new Response(null, { status: 304, headers });

  const head = request.method === 'HEAD';
  const requested = request.headers.get('range');
  const ifRange = request.headers.get('if-range');
  const range =
    !head && requested && !requested.includes(',') && (!ifRange || ifRange === etag) ? requested : undefined;
  const response = streamMedia({ ...file, mime: 'application/octet-stream' }, range, { head });
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}
