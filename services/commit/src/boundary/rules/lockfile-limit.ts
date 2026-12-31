import { MAX_LOCKFILE_PACKAGES } from '../lockfile-metadata.js';
import { dependencyLockPath } from '../overlay.js';
import type { BoundaryRule } from '../types.js';

/** First among the rules: an unverified lockfile also raises findings that don't say why. */
export const lockfileLimitRule: BoundaryRule = (input) =>
  input.lockfilePackagesOverLimit === undefined
    ? []
    : [
        {
          code: 'size',
          path: dependencyLockPath(input),
          detail: `the game has ${input.lockfilePackagesOverLimit} packages in its lockfile; the limit is ${MAX_LOCKFILE_PACKAGES}`,
        },
      ];
