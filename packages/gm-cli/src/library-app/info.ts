import type { ResolvedCard } from '@ogm/asset-cards';

import type { GmContext } from '../command.js';
import { assetOf, cardOf, lockOf, requireApp } from './catalogue.js';

export type AppInfo = { card: ResolvedCard; json: object; original: boolean | undefined };

/** What the app knows of an asset. One that games may not use has no lock entry, so no measured size either. */
export async function appInfo(ctx: GmContext, id: string): Promise<AppInfo | undefined> {
  requireApp(ctx);
  const asset = await assetOf(ctx, id);
  if (!asset) return undefined;
  const lock = asset.cardType === 'collection' ? undefined : await lockOf(ctx, id);
  if (!lock || !('entry' in lock)) return { card: cardOf(asset), json: asset, original: undefined };
  const { entry, original } = lock;
  return { card: cardOf(asset, entry.meta), json: { ...asset, meta: entry.meta, original }, original };
}
