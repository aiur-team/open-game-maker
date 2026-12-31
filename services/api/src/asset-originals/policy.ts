import type { Context } from 'hono';

import type { CardIndex, ResolvedCard } from '@ogm/asset-cards';
import type { Principal, SourceOriginals } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { isMaker, requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';

/**
 * Who gets the original files of the asset library (#4694). `licence`: only files whose licence lets them be passed on
 * leave the server. `members`: every signed-in maker of the instance, and their agent, gets every original.
 */
export const ORIGINALS_SETTINGS = ['licence', 'members'] as const;
export type OriginalsSetting = (typeof ORIGINALS_SETTINGS)[number];
export type OriginalAsset = {
  redistribution: string | undefined;
  /** The status of the asset's card and of its collection, where the caller knows them. */
  statuses?: readonly (string | undefined)[];
};

const KEY = 'assets.originals';

export function originalsSetting(db: Db): OriginalsSetting {
  const stored = db.select({ value: schema.appMeta.value }).from(schema.appMeta).where(eq(schema.appMeta.key, KEY));
  // Anything but the exact word is the stricter setting.
  return stored.get()?.value === 'members' ? 'members' : 'licence';
}

export function setOriginalsSetting(db: Db, value: OriginalsSetting): void {
  db.insert(schema.appMeta)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

/** What the library says of a card. One whose collection cannot be read is closed: nobody can tell its status. */
export function libraryOriginal(card: ResolvedCard, collections: CardIndex['collections']): OriginalAsset {
  const collection = card.collection === undefined ? card : collections[card.collection];
  return {
    redistribution: card.resolved.rights.redistribution,
    statuses: [card.status, collection?.status ?? 'quarantined'],
  };
}

export const isClosed = (statuses: OriginalAsset['statuses'] = []) =>
  statuses.some((status) => status === 'quarantined' || status === 'rejected');

/**
 * The one decision about original files, for the app and the command line; returns why not, or nothing. `onScreen` is
 * for the routes the app draws from: its editor, model viewer, fonts and sounds need the file itself, so a person sees
 * it there whatever its licence. An agent has no screen, so for an agent it changes nothing.
 */
export function originalRefusal(
  setting: OriginalsSetting,
  principal: Principal,
  asset: OriginalAsset,
  onScreen = false,
): 'forbidden' | 'asset_closed' | 'asset_original_restricted' | undefined {
  if (principal.kind !== 'user' || !isMaker(principal)) return 'forbidden';
  if (isClosed(asset.statuses)) return 'asset_closed';
  if (setting === 'members' || asset.redistribution === 'free' || (onScreen && !principal.agent)) return undefined;
  return 'asset_original_restricted';
}

/** Every route that sends an original asks this first. Previews may always leave, and so may the files of a build. */
export function requireOriginal(c: Context<ApiBindings>, asset: OriginalAsset, onScreen = false): void {
  const refusal = originalRefusal(originalsSetting(c.get('deps').db), requirePrincipal(c, ['user']), asset, onScreen);
  if (refusal) throw new HttpError(403, refusal);
}

/**
 * Which originals the archive of a game's source holds (#4695): a person has them all, as in the editor. For an agent it
 * is the free ones under either setting, because the commit service that packs it cannot see which are quarantined.
 */
export function sourceOriginals(principal: Principal): SourceOriginals {
  return principal.kind === 'user' && principal.agent ? 'free' : 'all';
}
