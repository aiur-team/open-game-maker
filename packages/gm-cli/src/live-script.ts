import { mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { overlayDirectory } from '@ogm/contracts/overlay-layout';

import { buildForkSnapshot, ensureForkDirectory, readGamePackage } from './fork-build.js';
import { overlayCleanupSafe } from './overlay-cleanup.js';

/** The package script a live generation runs: a folder game's lighter `build:live` when it declares one, else `build`. */
export function liveBuildScript(game: string, fork: boolean): { name: string; script: string } {
  const folder = (fork && overlayDirectory(game)) || game;
  const scripts: Record<string, unknown> = readGamePackage(folder, fork).scripts ?? {};
  const live = scripts['build:live'];
  const name = !fork && typeof live === 'string' && live ? 'build:live' : 'build';
  const script = scripts[name];
  return { name, script: typeof script === 'string' ? script : '' };
}

/**
 * Build a fork's live generation into `target` in the fork sandbox. An overlay's sandbox writes its output inside `ogm/`
 * only, while the host serves the generation from the fork root, so there the finished build is moved to `target`.
 */
export async function buildLiveFork(
  game: string,
  env: NodeJS.ProcessEnv,
  target: string,
  manager: 'npm' | 'pnpm',
): Promise<string | undefined> {
  const overlay = overlayDirectory(game);
  if (!overlay) return buildForkSnapshot(game, env, target, undefined, manager);
  const parent = join(overlay, '.gm', 'tmp');
  ensureForkDirectory(overlay, parent);
  const staged = mkdtempSync(join(parent, 'live-'));
  try {
    const history = await buildForkSnapshot(overlay, env, staged, undefined, manager);
    renameSync(staged, target);
    return history;
  } finally {
    if (overlayCleanupSafe(game, overlay, staged)) rmSync(staged, { recursive: true, force: true });
  }
}
