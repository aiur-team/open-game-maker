import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readGamePackage } from './fork-build.js';

export type PlayAreaConfig = false | { tap?: string; minFill?: number; maxOffset?: number; disabled?: boolean };

/** Template games may have no source manifest; require an SDK dependency and a game entry point. */
export function hasPlayAreaCheck(game: string, standalone = false): boolean {
  if (existsSync(join(game, 'gm.manifest.json'))) return true;
  if (!existsSync(join(game, 'index.html'))) return false;
  try {
    const pkg = readGamePackage(game, standalone);
    return [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies].some(
      (dependencies) => dependencies?.['@gm/sdk'] !== undefined,
    );
  } catch (error) {
    if (standalone) throw error;
    return false;
  }
}

/** Find an SDK game between the caller and the workspace root. */
export function findPlayAreaGame(cwd: string, root: string, standalone = false): string | undefined {
  let current = resolve(cwd);
  const boundary = resolve(root);
  for (;;) {
    if (hasPlayAreaCheck(current, standalone && current === boundary)) return current;
    if (current === boundary) return undefined;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/** Locate the enclosing game's manifest even when its build is nested below the game root. */
export function findPlayAreaConfig(dist: string): PlayAreaConfig {
  let current = resolve(dist);
  for (;;) {
    if (existsSync(join(current, 'gm.manifest.json'))) return readPlayAreaConfig(current);
    const parent = dirname(current);
    if (parent === current) return {};
    current = parent;
  }
}

export function readPlayAreaConfig(game: string): PlayAreaConfig {
  const path = join(game, 'gm.manifest.json');
  if (!existsSync(path)) return {};
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as { playArea?: PlayAreaConfig };
  const options = manifest.playArea ?? {};
  if (options === false) return false;
  if (
    typeof options !== 'object' ||
    options === null ||
    Array.isArray(options) ||
    (options.disabled !== undefined && typeof options.disabled !== 'boolean') ||
    (options.tap !== undefined && typeof options.tap !== 'string') ||
    (options.minFill !== undefined &&
      (typeof options.minFill !== 'number' ||
        !Number.isFinite(options.minFill) ||
        options.minFill < 0 ||
        options.minFill > 1)) ||
    (options.maxOffset !== undefined &&
      (typeof options.maxOffset !== 'number' ||
        !Number.isFinite(options.maxOffset) ||
        options.maxOffset < 0 ||
        options.maxOffset > 1))
  )
    throw new Error('invalid playArea configuration in gm.manifest.json');
  return options;
}
