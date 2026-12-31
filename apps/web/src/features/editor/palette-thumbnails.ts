import { apiUrl } from '../../lib/api/origin';
import type { EditorItem, EditorPreset, EditorSubcategory, GameManifest } from '@ogm/contracts/browser';

/** Resolve the build's palette and editor category images through the app's session-checked media endpoint. */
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
  const picture = (path: string): string | undefined => {
    if (/^(?:data|blob):/iu.test(path)) return path;
    if (!valid || !base) return undefined;
    try {
      // URL normalizes dot segments, so check the original path before resolving it.
      const rawPath = path.split(/[?#]/u, 1)[0]!.replace(/^(?:https?:)?\/\/[^/]+/iu, '');
      const rawParts = rawPath.split('/');
      for (let index = 0; index < rawParts.length; index++) {
        const raw = rawParts[index]!;
        if ((!raw && index === 0) || (raw === '.' && index === 0)) continue;
        const part = decodeURIComponent(raw);
        if (!part || part === '.' || part === '..' || /[/\\\0]/u.test(part)) return undefined;
      }
      const url = new URL(path, base);
      if (url.origin !== base.origin || url.username || url.password || /%2f|%5c/iu.test(url.pathname))
        return undefined;
      const scoped = buildRoots.find((root) => url.pathname.startsWith(root));
      const shared = /^\/a\/([a-f0-9]{64})\.([A-Za-z]+)$/u.exec(url.pathname);
      const file = shared ? `a/${url.pathname.slice(3)}` : scoped ? url.pathname.slice(scoped.length) : '';
      // The media route serves image files, never executable game content.
      const parts = file.split('/').map(decodeURIComponent);
      if (parts.some((part) => !part || part === '.' || part === '..' || /[/\\\0]/u.test(part))) return undefined;
      if (!/\.(?:png|jpe?g|gif|webp|avif|svg)$/iu.test(parts.at(-1)!)) return undefined;
      return apiUrl(prefix + parts.map(encodeURIComponent).join('/'));
    } catch {
      return undefined;
    }
  };
  /** An entry whose picture cannot be shown has none. */
  const pictured = <T extends { thumbnail?: string }>(entry: T): T => {
    const { thumbnail, ...rest } = entry;
    if (!thumbnail) return entry;
    const url = picture(thumbnail);
    return (url ? { ...entry, thumbnail: url } : rest) as T;
  };
  const withItems = <T extends { items?: EditorItem[] }>(chip: T): T =>
    chip.items ? { ...chip, items: chip.items.map(pictured) } : chip;
  const withPresets = <T extends { presets?: EditorPreset[] }>(list: T): T =>
    list.presets
      ? {
          ...list,
          presets: list.presets.map(({ picture: path, ...preset }) => {
            const url = path && picture(path);
            return url ? { ...preset, picture: url } : preset;
          }),
        }
      : list;
  const chip = (entry: EditorSubcategory): EditorSubcategory => {
    if (entry.kind === 'look') return withPresets(entry);
    if (entry.kind === 'group') return { ...entry, subcategories: entry.subcategories.map(withItems) };
    return entry.kind === 'assets' || entry.kind === 'test' ? withItems(entry) : entry;
  };
  return {
    ...manifest,
    palette: { ...manifest.palette, items: manifest.palette.items.map(pictured) },
    ...(manifest.editorCategories && {
      editorCategories: manifest.editorCategories.map(({ screenshot, ...category }) => {
        const url = screenshot && picture(screenshot);
        return {
          ...category,
          ...(url && { screenshot: url }),
          subcategories: category.subcategories.map(chip),
        };
      }),
    }),
  };
}
