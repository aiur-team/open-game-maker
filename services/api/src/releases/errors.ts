import type { BoundaryVerdict } from '@ogm/contracts';

import type { RightsReason } from './rights.js';

/** What the input check (#4531) found, and whether this person may let the build go out all the same. */
type InputRefusal = { inputs: { faults: string[]; mayOverride: boolean } };

export class ReleaseError extends Error {
  constructor(
    readonly code: string,
    readonly status: 403 | 404 | 409 | 422 | 502,
    readonly payload?: { verdict: BoundaryVerdict } | { rights: RightsReason[] } | InputRefusal,
  ) {
    super(code);
    this.name = 'ReleaseError';
  }
}
