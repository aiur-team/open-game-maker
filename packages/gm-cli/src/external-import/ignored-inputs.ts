import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function expandIgnoredInputs(checkout: string, artifact: string, roots: string[]): string[] {
  const paths = new Set<string>();
  const visit = (path: string) => {
    if (!path || path === artifact || path.startsWith(`${artifact}/`)) return;
    const absolute = join(checkout, path);
    const stat = lstatSync(absolute);
    if (stat.isDirectory()) {
      // A parent of the artifact is just its container; inspect other entries without marking the parent as input.
      if (!artifact.startsWith(`${path}/`)) paths.add(path);
      for (const name of readdirSync(absolute)) visit(`${path}/${name}`);
    } else paths.add(path);
  };
  for (const root of roots) visit(root.endsWith('/') ? root.slice(0, -1) : root);
  return [...paths];
}
