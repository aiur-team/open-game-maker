import { apiUrl } from '../../lib/api/origin';
import type { GameManifest } from '@ogm/contracts/browser';

/** Resolve palette images through the app's session-checked media endpoint. */
export function resolvePaletteThumbnails(
  manifest: GameManifest,
  gamesOrigin: string,
  gameId: string,
  buildId: string,
  preview: boolean,
  _draftGrant?: string,
  previewTicket?: string | number,
): GameManifest {
  const validId = /^[A-Za-z0-9_-]+$/u;
  const ticket = previewTicket === undefined ? '' : String(previewTicket);
  const valid =
    validId.test(gameId) &&
    validId.test(buildId) &&
    (!preview || (/^[1-9]\d{0,15}$/u.test(ticket) && /^preview-[0-9a-f-]{36}$/u.test(buildId)));
  const buildPath = `${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`;
  const buildRoots = [`/${preview ? 'p' : 'g'}/${buildPath}`, `/frame-bootstrap/${buildPath}`];
  let base: URL | undefined;
  try {
    const origin = new URL(gamesOrigin);
    if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password)
      throw new Error('invalid games origin');
    base = new URL(`${buildRoots[0]}index.html`, origin.origin);
  } catch {
    // Unresolvable images are removed below.
  }
  const prefix = preview
    ? `/api/v1/artifacts/media/p/${encodeURIComponent(gameId)}/${encodeURIComponent(ticket)}/${encodeURIComponent(buildId)}/`
    : `/api/v1/artifacts/media/d/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`;
  return {
    ...manifest,
    palette: {
      ...manifest.palette,
      items: manifest.palette.items.map((item) => {
        if (!item.thumbnail) return item;
        const { thumbnail, ...withoutThumbnail } = item;
        if (/^(?:data|blob):/iu.test(thumbnail)) return item;
        if (!valid || !base) return withoutThumbnail;
        try {
          // URL normalizes dot segments, so check the original path before resolving it.
          const rawPath = thumbnail.split(/[?#]/u, 1)[0]!.replace(/^(?:https?:)?\/\/[^/]+/iu, '');
          const rawParts = rawPath.split('/');
          for (let index = 0; index < rawParts.length; index++) {
            const raw = rawParts[index]!;
            if ((!raw && index === 0) || (raw === '.' && index === 0)) continue;
            const part = decodeURIComponent(raw);
            if (!part || part === '.' || part === '..' || /[/\\\0]/u.test(part)) return withoutThumbnail;
          }
          const url = new URL(thumbnail, base);
          if (url.origin !== base.origin || url.username || url.password || /%2f|%5c/iu.test(url.pathname))
            return withoutThumbnail;
          const scoped = buildRoots.find((root) => url.pathname.startsWith(root));
          const shared = /^\/a\/([a-f0-9]{64})\.([A-Za-z]+)$/u.exec(url.pathname);
          const path = shared ? `a/${url.pathname.slice(3)}` : scoped ? url.pathname.slice(scoped.length) : '';
          // The media route serves image files, never executable game content.
          const parts = path.split('/').map(decodeURIComponent);
          if (parts.some((part) => !part || part === '.' || part === '..' || /[/\\\0]/u.test(part)))
            return withoutThumbnail;
          if (!/\.(?:png|jpe?g|gif|webp|avif|svg)$/iu.test(parts.at(-1)!)) return withoutThumbnail;
          return { ...item, thumbnail: apiUrl(prefix + parts.map(encodeURIComponent).join('/')) };
        } catch {
          return withoutThumbnail;
        }
      }),
    },
  };
}
