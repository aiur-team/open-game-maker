import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

export function releaseOutcome(deps: AppDeps, buildId: string) {
  const outcome =
    deps.db
      .select({ value: schema.publishChecks.publishResult })
      .from(schema.publishChecks)
      .where(eq(schema.publishChecks.buildId, buildId))
      .get()?.value ?? 'skipped';
  return outcome === 'skipped_private'
    ? { publishResult: 'skipped', skipReason: 'private' }
    : { publishResult: outcome };
}
