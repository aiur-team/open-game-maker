import type { Context } from 'hono';

import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { isTrustedAppOrigin } from '../app/browser-origins.js';
import { HttpError } from '../app/errors.js';
import type { ApiBindings } from '../app/types.js';

// Kevin (2026-11-08): agents build games; playing them spends no tokens and no paid API. One instance-wide switch,
// off unless an instance admin turns it on.
const KEY = 'gameplay.paid_apis';

export function paidApisDuringGameplay(db: Db): boolean {
  return (
    db.select({ value: schema.appMeta.value }).from(schema.appMeta).where(eq(schema.appMeta.key, KEY)).get()?.value ===
    'on'
  );
}

export function setPaidApisDuringGameplay(db: Db, allowed: boolean): void {
  const value = allowed ? 'on' : 'off';
  db.insert(schema.appMeta)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

// Browser requests from the app and its trusted previews can use development tools. A game origin, including a games
// page identified by its Referer, stays inside the gameplay boundary. Opaque frame origins are gameplay too.
export function isGameplayRequest(c: Context<ApiBindings>): boolean {
  const { config } = c.get('deps');
  const games = new URL(config.gamesOrigin).origin;
  const origin = c.req.header('origin');
  if (origin !== undefined && (origin === games || !isTrustedAppOrigin(config, origin))) return true;
  const referer = c.req.header('referer');
  if (referer === undefined) return false;
  try {
    return new URL(referer).origin === games;
  } catch {
    return true;
  }
}

export function allowsMeteredDispatch(c: Context<ApiBindings>): boolean {
  return !isGameplayRequest(c) || paidApisDuringGameplay(c.get('deps').db);
}

// The metered-service boundary: every route that can dispatch to a paid provider calls this before it dispatches.
export function requireMeteredDispatch(c: Context<ApiBindings>): void {
  if (!allowsMeteredDispatch(c)) throw new HttpError(403, 'paid_apis_off_during_gameplay');
}
