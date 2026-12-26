import { readShortCode, snapshotPlayLink, ticketLinkPath, type ShortLinkTarget } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { newShortCode } from './codes.js';

type Link = Omit<typeof schema.shortLinks.$inferInsert, 'code' | 'createdAt'>;

function snapshotOf(deps: AppDeps, gameId: string, id: string) {
  const { id: snapshotId, buildId } = schema.playSnapshots;
  return deps.db
    .select({ id: snapshotId, buildId, gameId: schema.playSnapshots.gameId })
    .from(schema.playSnapshots)
    .where(and(eq(snapshotId, id), eq(schema.playSnapshots.gameId, gameId)))
    .get();
}

/** The app's own page for a target. Only ids come from the caller, so a code can lead nowhere else. */
export function linkOf(deps: AppDeps, target: ShortLinkTarget): Link {
  if (target.kind === 'task') {
    const core = target.source === 'core' || target.source === 'core:pc';
    const path = ticketLinkPath(target.source, target.ticket);
    return { kind: 'task', gameId: core ? null : target.source, targetId: target.ticket, path };
  }
  const snapshot = snapshotOf(deps, target.gameId, target.snapshotId);
  if (!snapshot) throw new HttpError(404, 'snapshot_not_found');
  const scenario = target.scenario
    ? { name: target.scenario, ...(target.seed === undefined ? {} : { seed: target.seed }) }
    : undefined;
  const { pathname, search } = new URL(snapshotPlayLink('https://app.invalid', snapshot, scenario));
  return { kind: 'snapshot', gameId: target.gameId, targetId: snapshot.id, path: `${pathname}${search}` };
}

/** The code of a link: the one it has already, or a new one. */
export function codeForLink(deps: AppDeps, link: Link): string {
  return deps.db.transaction(
    (tx) => {
      const { code, path } = schema.shortLinks;
      const existing = tx.select({ code }).from(schema.shortLinks).where(eq(path, link.path)).get();
      if (existing) return existing.code;
      const fresh = newShortCode(
        (taken) => tx.select({ code }).from(schema.shortLinks).where(eq(code, taken)).get() !== undefined,
      );
      tx.insert(schema.shortLinks)
        .values({ ...link, code: fresh, createdAt: new Date().toISOString() })
        .run();
      return fresh;
    },
    { behavior: 'immediate' },
  );
}

/** The link behind a code, as long as what it leads to is still there. */
export function linkOfCode(deps: AppDeps, typed: string): typeof schema.shortLinks.$inferSelect | undefined {
  const code = readShortCode(typed);
  if (!code) return undefined;
  const link = deps.db.select().from(schema.shortLinks).where(eq(schema.shortLinks.code, code)).get();
  if (link?.kind === 'snapshot' && !(link.gameId && snapshotOf(deps, link.gameId, link.targetId))) return undefined;
  return link;
}
