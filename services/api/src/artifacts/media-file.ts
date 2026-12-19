export const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
};

/** A request's media file (encoded segments) and lower-case extension, or null for anything else. */
export function mediaFile(raw: string, imagesOnly: boolean): { file: string; extension: string } | null {
  try {
    const segments = raw.split('/').map(decodeURIComponent);
    if (
      segments.some(
        (part) =>
          !part ||
          part === '.' ||
          part === '..' ||
          /[/\\]/u.test(part) ||
          [...part].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127),
      )
    )
      return null;
    if (!segments.at(-1)!.includes('.')) return null;
    const extension = segments.at(-1)!.split('.').at(-1)!.toLowerCase();
    if (!Object.hasOwn(MEDIA_TYPES, extension)) return null;
    if (imagesOnly && !MEDIA_TYPES[extension]!.startsWith('image/')) return null;
    return { file: segments.map(encodeURIComponent).join('/'), extension };
  } catch {
    return null;
  }
}

/*
 * A complete build never changes, so its id and the file path name the bytes (#3356). The browser reuses the media for
 * an hour, then asks again: access checks run on that request, and an unchanged file costs a 304, not its bytes. The
 * hour bounds how long a revoked viewer can still see media they already loaded.
 */
export const mediaTag = (buildId: string, file: string) => `"${buildId}/${file}"`;

export const mediaCacheHeaders = (tag: string | null): Record<string, string> =>
  tag ? { 'Cache-Control': 'private, max-age=3600', ETag: tag } : { 'Cache-Control': 'no-store' };

export const unchangedMedia = (tag: string) => new Response(null, { status: 304, headers: mediaCacheHeaders(tag) });
