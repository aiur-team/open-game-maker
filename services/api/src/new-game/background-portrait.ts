import { createHash } from 'node:crypto';

import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { readBlob } from '../build-chat/attachments.js';
import { isStopped } from '../costs/stops.js';
import { enqueueLogoRequest } from './logo-broker.js';
import { findRequest, finishPendingRequest, generationDeadline, settleLogoOptions, type LogoRequest } from './logos.js';

// Kevin, 2026-12-20: "thumbnail backgrounds need both horizontal and vertical variants ... once a horizontal image is
// generated let's just create a background job to generate the vertical variant. so the user doesn't have to approve
// both". The creator approves the horizontal background; its tall variant is an edit of that image, in its style.

const table = schema.newGameLogoRequests;

/** The tall variant's request id: one per background, so a repeated read can never start a second job. */
export function portraitVariantId(id: string): string {
  const hex = createHash('sha256').update(`${id}:portrait`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-b${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const backgroundPortraitFile = (id: string) => `${id}-background-portrait.png`;

async function startPortraitVariant(deps: AppDeps, background: LogoRequest): Promise<void> {
  const workspace = deps.config.newGameLogoWorkspace;
  const hash = background.generated?.hashes[0];
  // While images are stopped no row is written, so a later read starts it.
  if (!workspace || !hash || background.status !== 'ready' || isStopped(deps.db, 'images')) return;
  const row: LogoRequest = {
    id: portraitVariantId(background.id),
    ownerId: background.ownerId,
    title: background.title,
    lookId: background.lookId,
    vibe: background.vibe,
    kind: 'background-portrait',
    attempt: 0,
    createdAt: new Date().toISOString(),
    status: 'pending',
    generated: null,
  };
  if (!deps.db.insert(table).values(row).onConflictDoNothing().run().changes) return;
  try {
    const base = await readBlob(deps.blobStore, hash);
    if (!base) throw new Error('background image missing');
    await enqueueLogoRequest(workspace, {
      id: row.id,
      title: row.title,
      direction: {},
      references: { paths: [], cards: [] },
      base,
      plate: { portrait: true },
      expiresAt: generationDeadline(row),
    });
  } catch {
    // The game keeps its horizontal background; the loading screen then shows its usual art.
    finishPendingRequest(deps, row, 'failed');
  }
}

/**
 * The chosen background's tall variant once it is ready. The first read starts the job; later reads take in its
 * result, so it needs no second approval and no poll of its own.
 */
export async function backgroundPortrait(
  deps: AppDeps,
  background: LogoRequest,
  requests?: ReadonlyMap<string, LogoRequest>,
): Promise<{ file: string; hash: NonNullable<LogoRequest['generated']>['hashes'][number] } | undefined> {
  const id = portraitVariantId(background.id);
  const row = requests?.get(id) ?? findRequest(deps, id);
  if (!row) {
    void startPortraitVariant(deps, background).catch(() => undefined);
    return undefined;
  }
  if (row.kind !== 'background-portrait' || row.ownerId !== background.ownerId) return undefined;
  const settled = row.status === 'pending' ? await settleLogoOptions(deps, row).catch(() => row) : row;
  const hash = settled.generated?.hashes[0];
  return hash ? { file: backgroundPortraitFile(background.id), hash } : undefined;
}
