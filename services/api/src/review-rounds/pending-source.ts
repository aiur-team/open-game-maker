import { schema, type Db } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import type { InboxDismissal } from '../commands/dismissals.js';
import { readTaskSource } from './task-provenance.js';

export type DeliverySource = { repo: string; daemon: string };

export function itemSource(
  db: Db,
  gameId: string,
  kind: 'round' | 'preview',
  itemId: string,
  ticket: string,
): DeliverySource | null {
  const recorded = readTaskSource(db, gameId, kind, itemId);
  const links = db
    .select()
    .from(schema.reviewTaskLinks)
    .where(
      and(
        eq(schema.reviewTaskLinks.gameId, gameId),
        eq(schema.reviewTaskLinks.kind, kind),
        eq(schema.reviewTaskLinks.itemId, itemId),
      ),
    )
    .all();
  if (recorded && recorded.ticket !== ticket) return null;
  if (links.some((link) => link.ticket !== ticket)) return null;
  const repos = new Set([...(recorded ? [recorded.repo] : []), ...links.map((link) => link.repo.toLowerCase())]);
  const daemons = new Set([...(recorded?.daemon ? [recorded.daemon] : []), ...links.map((link) => link.daemon)]);
  if (repos.size !== 1 || daemons.size !== 1) return null;
  return { repo: [...repos][0]!, daemon: [...daemons][0]! };
}

export function inboxSource(db: Db, record: InboxDismissal): DeliverySource | null {
  if (record.origin?.repo && record.origin.daemon) return record.origin;
  if (!record.source.startsWith('game:')) return null;
  const gameId = record.source.slice(5);
  const origins = new Set<string>();
  for (const command of record.commands) {
    const links = db
      .select()
      .from(schema.reviewTaskLinks)
      .where(
        and(
          eq(schema.reviewTaskLinks.gameId, gameId),
          eq(schema.reviewTaskLinks.commandId, command.id),
          eq(schema.reviewTaskLinks.ticket, command.ticket),
        ),
      )
      .all();
    if (!links.length) return null;
    for (const link of links) {
      const origin = itemSource(db, gameId, link.kind, link.itemId, command.ticket);
      if (!origin || origin.repo !== link.repo.toLowerCase() || origin.daemon !== link.daemon) return null;
      origins.add(JSON.stringify(origin));
    }
  }
  return origins.size === 1 ? (JSON.parse([...origins][0]!) as DeliverySource) : null;
}
