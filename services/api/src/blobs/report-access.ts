import type { BlobHash } from '@ogm/blob-store';
import { authorize } from '@ogm/policy';
import type { Context } from 'hono';

import { actorFromPrincipal } from '../accounts/actor.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';

/** Apply the same report-view permission as the bundle route, on every blob request. */
export function isReportBlobAllowed(c: Context<ApiBindings>, hash: BlobHash): boolean {
  const principal = requirePrincipal(c, ['user']);
  const report = c
    .get('deps')
    .sqlite.prepare(
      `
    SELECT 1 FROM reports
    JOIN games ON games.id = reports.game_id
    WHERE reports.bundle_key = ?
  `,
    )
    .get(hash);
  return report !== undefined && authorize(actorFromPrincipal(principal), 'report.view').ok;
}
