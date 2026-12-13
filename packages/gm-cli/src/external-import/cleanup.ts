import { chmodSync, existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Remove an owned temporary tree even when a recipe made directories read-only. */
export function removePrivateTree(root: string): void {
  if (!existsSync(root)) return;
  const prepare = (path: string) => {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return;
    chmodSync(path, 0o700);
    for (const name of readdirSync(path)) prepare(join(path, name));
  };
  prepare(root);
  rmSync(root, { recursive: true, force: true });
}
