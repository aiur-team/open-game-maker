import { sql } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import type { SignatureScope } from './signature.js';

// A muted report has its signature row but adds nothing to the count that routes real reports.
export function countSignature(
  db: Db,
  input: { sig: string; scope: SignatureScope; gameId: string; at: string; muted: boolean },
): void {
  const counted = input.muted ? 0 : 1;
  db.insert(schema.reportSignatures)
    .values({
      signature: input.sig,
      scope: input.scope,
      gameId: input.scope === 'game' ? input.gameId : null,
      count: counted,
      firstAt: input.at,
      lastAt: input.at,
      status: 'open',
    })
    .onConflictDoUpdate({
      target: schema.reportSignatures.signature,
      set: { count: sql`${schema.reportSignatures.count} + ${counted}`, lastAt: input.at },
    })
    .run();
}
