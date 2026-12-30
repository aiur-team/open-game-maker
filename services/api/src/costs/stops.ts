import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { schema, type Db } from '@ogm/db';
import { inArray, isNotNull } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { PROVIDERS, type ProviderId } from './providers.js';

export const PAUSED_BY_ADMIN = 'paused_by_admin';

/** Whether an admin, or a limit an admin set, stopped this provider or all of them. Read from the database each time. */
export function isStopped(db: Db, provider: ProviderId): boolean {
  const { costControls } = schema;
  return db
    .select({ stoppedAt: costControls.stoppedAt })
    .from(costControls)
    .where(inArray(costControls.provider, [provider, 'total']))
    .all()
    .some(({ stoppedAt }) => stoppedAt !== null);
}

/** The emergency stop: every route that can cause a paid call asks this before it does. */
export function requireNotStopped(db: Db, provider: ProviderId): void {
  if (isStopped(db, provider)) throw new HttpError(503, PAUSED_BY_ADMIN, 'Paused by an admin');
}

export function stoppedProviders(db: Db): ProviderId[] {
  const { costControls } = schema;
  const stopped = new Set(
    db
      .select({ id: costControls.provider })
      .from(costControls)
      .where(isNotNull(costControls.stoppedAt))
      .all()
      .map(({ id }) => id),
  );
  return PROVIDERS.map(({ id }) => id).filter((id) => stopped.has(id) || stopped.has('total'));
}

/**
 * The stops for this host's own scripts (deploys, the image broker, the worker launcher), which do not ask the API. The
 * database stays the truth; the file is written again after every change, each minute and at every start.
 */
export function writeStopsFile(db: Db, file: string): void {
  const text = `${JSON.stringify({ stopped: stoppedProviders(db) })}\n`;
  let old: string | undefined;
  try {
    old = readFileSync(file, 'utf8');
  } catch {
    // Not there yet, or unreadable: written below.
  }
  if (old === text) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, text);
  renameSync(`${file}.new`, file);
}
