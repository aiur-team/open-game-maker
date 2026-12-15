import { lstatSync, readFileSync, writeFileSync } from 'node:fs';

function readManifest(path: string): Record<string, unknown> {
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('manifest must be a JSON object');
  return value as Record<string, unknown>;
}

/** Keep source manifest fields while carrying the SDK's build-derived gallery declaration. */
export function stageGameManifest(source: string, target: string): void {
  if (!lstatSync(source).isFile()) throw new Error('manifest must be a regular file');
  let targetExists = true;
  try {
    if (!lstatSync(target).isFile()) throw new Error('manifest must be a regular file');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    targetExists = false;
  }
  const staged = readManifest(source);
  const built = targetExists ? readManifest(target) : undefined;
  delete staged.uiLibrary;
  if (typeof built?.uiLibrary === 'string') staged.uiLibrary = built.uiLibrary;
  writeFileSync(target, `${JSON.stringify(staged, null, 2)}\n`, { flag: targetExists ? 'w' : 'wx' });
}
