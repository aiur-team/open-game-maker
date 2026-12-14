import { posix } from 'node:path';

/** Expose only card-declared files beneath a glTF's directory, through opaque media roles. */
export function sourceMedia(
  id: string,
  sourcePath: string | undefined,
  files: readonly { path: string }[],
  uses: readonly string[],
) {
  const resources: { path: string; url: string }[] = [];
  const paths: string[] = [];
  if (!sourcePath?.toLowerCase().endsWith('.gltf') || !uses.includes('in-game')) return { resources, paths };
  const marker = '/extracted/';
  const split = sourcePath.indexOf(marker);
  if (split < 0) return { resources, paths };
  const root = sourcePath.slice(0, split + marker.length);
  const directory = posix.dirname(sourcePath.slice(split + marker.length));
  for (const file of files) {
    if (!['.bin', '.png', '.jpg', '.jpeg', '.webp'].includes(posix.extname(file.path).toLowerCase())) continue;
    if (
      file.path.includes('\\') ||
      file.path.startsWith('/') ||
      file.path.split('/').some((part) => part === '..' || part === '.')
    )
      continue;
    const relative = posix.relative(directory, file.path);
    if (!relative || relative.startsWith('../') || relative === '..' || root + file.path === sourcePath) continue;
    const index = paths.length;
    paths.push(root + file.path);
    resources.push({ path: relative, url: `/api/catalog/assets/${encodeURIComponent(id)}/media/source-file-${index}` });
  }
  return { resources, paths };
}
