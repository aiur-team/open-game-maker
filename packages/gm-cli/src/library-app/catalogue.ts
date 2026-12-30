import { createHash } from 'node:crypto';

import type { CatalogAsset, ResolvedCard } from '@ogm/asset-cards';
import type { LockEntry } from '@ogm/contracts';
import { AssetsLockSchema } from '@ogm/contracts/assets';

import { errorOf, userFile, userRequest, type Answer } from '../account/client.js';
import { plain } from '../account/sign-in.js';
import { readCredential } from '../account/store.js';
import { CommandError, UsageError, type GmContext } from '../command.js';
import { downloadsOf, keep, previewPath } from './store.js';

/** The asset catalogue of the app this machine is signed in at, for a machine without the library (#4694). */

export type LockAnswer = {
  entry: LockEntry;
  /** Whether the instance's setting lets the originals go to this user. */
  original: boolean;
  files: { path: string; sha256: string; bytes: number; url?: string; image?: { width: number; height: number } }[];
};
export type NotUsable = { rule: string; detail: string };

const SAYS: Record<string, string> = {
  forbidden: 'your user may not use the asset catalogue; that needs a maker’s account',
  catalog_unavailable: 'the app has no asset catalogue right now; try again in a few minutes',
  cursor_expired: 'the catalogue changed during the search; search again',
};

function failed(answer: Answer): CommandError {
  const error = errorOf(answer);
  return new CommandError(
    (error && Object.hasOwn(SAYS, error) && SAYS[error]) || `the app answered ${answer.status} ${plain(error ?? '')}`,
  );
}

/** The commands that work with either ask this first. */
export function requireApp(ctx: GmContext): string {
  if (!readCredential(ctx))
    throw new UsageError(
      'no asset library found on this machine, and it is not signed in to an app that has one',
      'gm login --app <the address of the app>, or set OGM_ASSETS_ROOT to a library',
    );
  return downloadsOf(ctx)!;
}

export async function catalogue<T>(ctx: GmContext, path: string): Promise<T> {
  const answer = await userRequest(ctx, `/api/catalog${path}`);
  if (answer.status !== 200) throw failed(answer);
  return answer.body as T;
}

const assetPath = (id: string, rest = '') => `/api/catalog/assets/${encodeURIComponent(id)}${rest}`;

export async function assetOf(ctx: GmContext, id: string): Promise<CatalogAsset | undefined> {
  const answer = await userRequest(ctx, assetPath(id));
  if (answer.status === 404) return undefined;
  if (answer.status !== 200) throw failed(answer);
  return answer.body as CatalogAsset;
}

/** The lock entry that the library's own machine would write, or why the asset cannot be used. */
export async function lockOf(ctx: GmContext, id: string): Promise<LockAnswer | NotUsable> {
  const answer = await userRequest(ctx, assetPath(id, '/lock'));
  const error = errorOf(answer);
  if (answer.status === 404) return { rule: 'unknown-id', detail: 'asset is not present in the current index' };
  if (error === 'asset_closed') return { rule: 'quarantined', detail: 'the library closed this asset' };
  if (error === 'asset_not_usable') {
    const { rule, detail } = answer.body as NotUsable;
    return { rule: plain(rule), detail: plain(detail) };
  }
  if (answer.status !== 200) throw failed(answer);
  const { entry, original, files } = answer.body as LockAnswer;
  const parsed = AssetsLockSchema.safeParse({ version: 1, family: 'pixel-art', pov: 'iso', assets: [entry] });
  if (!parsed.success || entry.id !== id || !Array.isArray(files))
    throw new CommandError(`the app sent a lock entry for ${plain(id)} that this gm cannot read; update gm`);
  return { entry: parsed.data.assets[0]!, original, files };
}

export async function download(ctx: GmContext, id: string, sha256: string): Promise<Buffer> {
  const answer = await userFile(ctx, assetPath(id, `/files/${sha256}`));
  if (!answer.bytes) throw failed(answer);
  if (createHash('sha256').update(answer.bytes).digest('hex') !== sha256)
    throw new CommandError(`the app sent other bytes for ${plain(id)} than its lock entry names; try again`);
  return answer.bytes;
}

/** The picture that the app shows for an asset; undefined when it has none. */
export async function preview(ctx: GmContext, id: string): Promise<Buffer | undefined> {
  let answer = await userFile(ctx, assetPath(id, '/media/tile'));
  /* An app that makes no tiles points at the preview itself. */
  const role = answer.status === 302 ? /\/media\/([a-z]+)$/u.exec(answer.location ?? '')?.[1] : undefined;
  if (role) answer = await userFile(ctx, assetPath(id, `/media/${role}`));
  if (answer.bytes) return answer.bytes;
  if (answer.status === 404 || errorOf(answer) === 'asset_original_restricted') return undefined;
  throw failed(answer);
}

/** What the app says of an asset as the card that the commands read in a library. */
export function cardOf(asset: CatalogAsset, meta: LockEntry['meta'] = {}, thumb?: string): ResolvedCard {
  const seconds = asset.durationSeconds;
  return {
    id: asset.id,
    card_type: asset.cardType ?? 'asset',
    status: 'reviewed',
    title: asset.title,
    kind: asset.kind ?? undefined,
    subkind: asset.type,
    ...meta,
    ...(seconds === undefined ? {} : { audio: { duration_s: seconds } }),
    ...(asset.aiGenerated && !meta.generation ? { generation: { method: 'ai' } } : {}),
    ...(thumb ? { previews: { thumb } } : {}),
    resolved: { license: asset.license, rights: asset.rights, style_family: asset.style ?? undefined },
  } as unknown as ResolvedCard;
}

/** The cards of some ids with their previews in `root`, as `gm assets sheet` draws them. */
export async function previewCards(ctx: GmContext, ids: string[]): Promise<{ root: string; cards: ResolvedCard[] }> {
  const downloads = requireApp(ctx);
  const root = previewPath(downloads, 'sheet');
  const cards: ResolvedCard[] = [];
  for (const asset of await assetsOf(ctx, ids)) {
    const name = createHash('sha256').update(asset.id).digest('hex');
    const image = await preview(ctx, asset.id);
    if (image) await keep(previewPath(downloads, `sheet/${name}`), image);
    cards.push(cardOf(asset, {}, image && name));
  }
  return { root, cards };
}

/** Every asset, or a refusal that names the ids the app does not know. */
export async function assetsOf(ctx: GmContext, ids: string[]): Promise<CatalogAsset[]> {
  const found: CatalogAsset[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const asset = await assetOf(ctx, id);
    if (asset) found.push(asset);
    else missing.push(id);
  }
  if (missing.length > 0)
    throw new UsageError(`unknown card id ${missing.join(', ')}`, 'gm assets search <words> to find ids');
  return found;
}
