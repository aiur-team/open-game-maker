import { readGamePackage } from './fork-build.js';

/** The package script a live generation runs: a folder game's lighter `build:live` when it declares one, else `build`. */
export function liveBuildScript(game: string, fork: boolean): { name: string; script: string } {
  const scripts: Record<string, unknown> = readGamePackage(game, fork).scripts ?? {};
  const live = scripts['build:live'];
  const name = !fork && typeof live === 'string' && live ? 'build:live' : 'build';
  const script = scripts[name];
  return { name, script: typeof script === 'string' ? script : '' };
}
