import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { CATALOG_SEARCH_BUSY_EXIT } from './catalog-search-lock.js';

/** Held by the detached rebuild a search starts, so concurrent searches never rebuild the snapshot twice. */
const REBUILD_LOCK = '.catalog-search.lock';

/**
 * Run the rebuild in a detached process, so it finishes and saves the snapshot even when the search that started it
 * is killed by its caller's timeout (#2448). With a usable snapshot, answer as soon as the refresh is spawned.
 * With no usable snapshot, wait for this rebuild or report contention immediately.
 */
export function refreshDetached(root: string, wait: boolean): Promise<'started' | 'busy' | 'unavailable'> {
  try {
    accessSync(join(root, 'index'), constants.W_OK);
  } catch {
    return Promise.resolve('unavailable');
  }
  const node = [
    process.execPath,
    fileURLToPath(new URL('../dist/catalog-refresh.js', import.meta.url)),
    root,
    // A missing snapshot is satisfied by any fresh one created before the refresh process opened it.
    String(wait ? 0 : Date.now()),
  ];
  return new Promise((resolve) => {
    const start = (command: string, args: string[], fallback?: () => void) => {
      const child = spawn(command, args, { detached: true, stdio: 'ignore' });
      child.on('error', () => (fallback ? fallback() : resolve('unavailable')));
      if (wait) child.on('exit', (code) => resolve(code === CATALOG_SEARCH_BUSY_EXIT ? 'busy' : 'started'));
      // A waiting search keeps the child referenced, or Node would exit with the search unsettled.
      else child.on('spawn', () => resolve('started')).unref();
    };
    const lock = join(root, 'index', REBUILD_LOCK);
    // The child also takes the full-search lock for hosts without flock and for in-process fallback searches.
    start('flock', ['-n', '-E', String(CATALOG_SEARCH_BUSY_EXIT), lock, ...node], () => start(node[0]!, node.slice(1)));
  });
}
