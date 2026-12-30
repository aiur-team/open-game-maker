import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AppDeps } from '../app/types.js';
import { picturesOf } from '../input-checks/run.js';

/** The input check names its pictures after the way of playing and the moment: `mouse-failed.png`. */
const PICTURE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\.png$/u;

/** The pictures of a build that failed its input check: those of the moment it failed, else all there are. */
export function picturesIn(deps: AppDeps, buildId: string): string[] {
  let names: string[];
  try {
    names = readdirSync(picturesOf(deps, buildId)).filter((name) => PICTURE.test(name));
  } catch {
    return [];
  }
  const failed = names.filter((name) => name.endsWith('-failed.png'));
  return (failed.length ? failed : names).sort();
}

export function readPicture(deps: AppDeps, buildId: string, name: string): Buffer | undefined {
  return picturesIn(deps, buildId).includes(name) ? readFileSync(join(picturesOf(deps, buildId), name)) : undefined;
}
