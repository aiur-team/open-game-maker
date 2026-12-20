import { randomUUID } from 'node:crypto';

import { LOGO_IMAGE_TYPES, MAX_IMAGE_ATTACHMENT_BYTES } from '@ogm/contracts';
import type { BlobHash } from '@ogm/blob-store';
import { schema } from '@ogm/db';
import { and, count, desc, eq, gte, inArray, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { readBlob } from '../build-chat/attachments.js';
import type { GameRow } from '../games/games.js';
import {
  enqueueLogoRequest,
  logoLookDirection,
  logoLookReferences,
  logoOptionCount,
  logoSubmissionExists,
  logoUploadPng,
  readLogoReceipt,
  readLogoOptions,
  type LogoFailureReason,
} from './logo-broker.js';

const table = schema.newGameLogoRequests;
type LogoRequest = typeof table.$inferSelect;
type LogoResult = LogoRequest & { reason?: LogoFailureReason };
type LogoSelection = NonNullable<GameRow['newGameLogo']>;
const requestId = z.uuid();
const requestKey = requestId.transform((value) => value.toLowerCase());
const optionIndex = z
  .number()
  .int()
  .min(0)
  .max(logoOptionCount - 1);
const look = {
  lookId: z
    .string()
    .regex(/^[\w:-]{1,200}$/u)
    .optional(),
  vibe: z.string().trim().min(1).max(200).optional(),
};
// The creator's optional reference image, base64 in the JSON body (Kevin, 2026-12-20: "optional image upload").
export const maxLogoImageBytes = MAX_IMAGE_ATTACHMENT_BYTES;
const logoImage = z
  .object({
    mime: z.enum(LOGO_IMAGE_TYPES),
    data: z
      .string()
      .max(Math.ceil(maxLogoImageBytes / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/u),
  })
  .strict();
export const logoRequestBody = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/[^\p{C}\s]/u),
    refresh: z.boolean().optional(),
    requestKey: requestKey.optional(),
    messages: z.array(z.string().trim().min(1).max(500)).max(8).optional(),
    image: logoImage.optional(),
    // Kevin, 2026-12-20: the next message edits the current logo, one of this creator's generated options.
    base: z.object({ requestId, index: optionIndex }).strict().optional(),
    ...look,
  })
  .strict();
const maxQueuedPerHour = 6;
const fallbackChoices = {
  fallbackRequestId: requestId.optional(),
  fallbackRequestIds: z.array(requestId).max(maxQueuedPerHour).optional(),
};
export const logoChoice = z
  .union([
    z.object({ requestId, index: optionIndex.optional(), ...fallbackChoices }).strict(),
    z.object({ requestKey, ...fallbackChoices }).strict(),
  ])
  .refine((choice) => {
    const { fallbackRequestId, fallbackRequestIds } = choice;
    if (fallbackRequestId && fallbackRequestIds) return false;
    return !('index' in choice && choice.index !== undefined && (fallbackRequestId || fallbackRequestIds));
  });
type LogoInput = z.infer<typeof logoRequestBody>;

const hourMs = 60 * 60 * 1000;
const generationTimeoutMs = 20 * 60 * 1000;
const receiptGraceMs = 5000;
const reservationGraceMs = 5000;
const ingestions = new WeakMap<AppDeps, Map<string, Promise<LogoRequest>>>();
const submissions = new WeakMap<AppDeps, Set<string>>();

function generationDeadline(request: LogoRequest): number {
  return Date.parse(request.createdAt) + generationTimeoutMs;
}

function findRequest(deps: AppDeps, id: string): LogoRequest | undefined {
  return deps.db.select().from(table).where(eq(table.id, id)).get();
}

export function ownedLogoRequest(deps: AppDeps, ownerId: string, id: string): LogoRequest {
  if (!requestId.safeParse(id).success) throw new HttpError(404, 'logo_request_not_found');
  const request = findRequest(deps, id);
  if (!request || request.ownerId !== ownerId) throw new HttpError(404, 'logo_request_not_found');
  return request;
}

function writeRequest(deps: AppDeps, ownerId: string, input: LogoInput, status: LogoRequest['status']): LogoRequest {
  const request: LogoRequest = {
    id: input.requestKey ?? randomUUID(),
    ownerId,
    title: input.title,
    lookId: input.lookId ?? null,
    vibe: input.vibe ?? null,
    createdAt: new Date().toISOString(),
    status,
    generated: null,
  };
  deps.db.insert(table).values(request).run();
  return request;
}

function finishPendingRequest(deps: AppDeps, request: LogoRequest, status: 'failed' | 'fallback'): LogoRequest {
  deps.db
    .update(table)
    .set({ status })
    .where(and(eq(table.id, request.id), eq(table.status, 'pending')))
    .run();
  return findRequest(deps, request.id) ?? { ...request, status };
}

function recentRequest(deps: AppDeps, ownerId: string, input: LogoInput): LogoRequest | undefined {
  return deps.db
    .select()
    .from(table)
    .where(
      and(
        eq(table.ownerId, ownerId),
        gte(table.createdAt, new Date(Date.now() - hourMs).toISOString()),
        eq(table.title, input.title),
        input.lookId ? eq(table.lookId, input.lookId) : isNull(table.lookId),
        input.vibe ? eq(table.vibe, input.vibe) : isNull(table.vibe),
      ),
    )
    .orderBy(desc(table.createdAt))
    .get();
}

export async function requestLogoOptions(deps: AppDeps, ownerId: string, input: LogoInput): Promise<LogoResult> {
  const { newGameLogoWorkspace, assetsRoot } = deps.config;
  const baseHash =
    input.base && ownedLogoRequest(deps, ownerId, input.base.requestId).generated?.hashes[input.base.index];
  if (input.base && !baseHash) throw new HttpError(409, 'logo_base_unavailable');
  const configured = !!newGameLogoWorkspace;
  const request = deps.sqlite
    .transaction(() => {
      if (input.requestKey) {
        const existing = findRequest(deps, input.requestKey);
        if (existing) {
          if (
            existing.ownerId !== ownerId ||
            existing.title !== input.title ||
            existing.lookId !== (input.lookId ?? null) ||
            existing.vibe !== (input.vibe ?? null)
          )
            throw new HttpError(409, 'logo_request_key_used');
          return { request: existing, enqueue: false, recover: existing.status === 'pending' };
        }
      } else if (!input.refresh && !input.messages?.length && !input.image && !input.base) {
        const existing = recentRequest(deps, ownerId, input);
        if (existing) return { request: existing, enqueue: false };
      }
      const countRecent = configured
        ? (deps.db
            .select({ value: count() })
            .from(table)
            .where(
              and(
                eq(table.ownerId, ownerId),
                gte(table.createdAt, new Date(Date.now() - hourMs).toISOString()),
                ne(table.status, 'fallback'),
              ),
            )
            .get()?.value ?? 0)
        : 0;
      const enqueue = configured && countRecent < maxQueuedPerHour;
      const reason: LogoFailureReason | undefined = !configured
        ? 'not_configured'
        : !enqueue
          ? 'hourly_limit'
          : undefined;
      const request: LogoResult = { ...writeRequest(deps, ownerId, input, enqueue ? 'pending' : 'fallback'), reason };
      return { request, enqueue };
    })
    .immediate();
  if (!newGameLogoWorkspace || (!request.enqueue && !request.recover)) return settleLogoOptions(deps, request.request);
  const id = request.request.id;
  let active = submissions.get(deps);
  if (!active) {
    active = new Set();
    submissions.set(deps, active);
  }
  if (active.has(id)) return request.request;
  active.add(id);
  try {
    if (
      request.recover &&
      (Date.now() >= generationDeadline(request.request) || (await logoSubmissionExists(newGameLogoWorkspace, id)))
    )
      return settleLogoOptions(deps, request.request);
    const [references, upload, base] = await Promise.all([
      assetsRoot && input.lookId ? logoLookReferences(assetsRoot, input.lookId) : { paths: [], cards: [] },
      input.image && logoUploadPng(input.image.data),
      baseHash && readBlob(deps.blobStore, baseHash as BlobHash),
    ]);
    if (baseHash && !base) throw new HttpError(409, 'logo_base_unavailable');
    await enqueueLogoRequest(newGameLogoWorkspace, {
      id,
      title: input.title,
      direction: {
        look: input.lookId ? logoLookDirection(input.lookId) : undefined,
        vibe: input.vibe,
        messages: input.messages,
      },
      references,
      upload,
      base: base || undefined,
      expiresAt: generationDeadline(request.request),
    });
    return request.request;
  } catch (error) {
    // A refused image still counts toward the hourly limit, so bad uploads cannot be retried for free.
    const failed = finishPendingRequest(deps, request.request, error instanceof HttpError ? 'failed' : 'fallback');
    if (error instanceof HttpError) throw error;
    return { ...failed, reason: 'service_unavailable' };
  } finally {
    active.delete(id);
  }
}

export function chooseGameLogo(
  deps: AppDeps,
  ownerId: string,
  title: string,
  choice: z.infer<typeof logoChoice>,
): LogoSelection {
  const awaiting = { title, expiresAt: Date.now() + reservationGraceMs };
  const primaryId = 'requestId' in choice ? choice.requestId : choice.requestKey;
  const fallbackIds = choice.fallbackRequestIds ?? (choice.fallbackRequestId ? [choice.fallbackRequestId] : []);
  const fallbacks: NonNullable<LogoSelection['fallbacks']> = [];
  for (const requestId of new Set(fallbackIds)) {
    if (requestId === primaryId) continue;
    const fallback = findRequest(deps, requestId);
    if (!fallback) fallbacks.push({ requestId, awaiting });
    else if (fallback.ownerId === ownerId && fallback.title === title) fallbacks.push({ requestId });
  }
  const fallbackSelection = fallbacks.length ? { fallbacks } : {};
  if ('requestId' in choice) {
    const logo = ownedLogoRequest(deps, ownerId, choice.requestId);
    if (logo.title !== title) throw new HttpError(409, 'logo_title_changed');
    if (choice.index !== undefined && !logo.generated?.hashes[choice.index])
      throw new HttpError(409, 'logo_options_pending');
    return { requestId: logo.id, index: choice.index ?? null, ...fallbackSelection };
  }
  // Finish can lose the acknowledgement while this wizard's exact request is being queued.
  const request = findRequest(deps, choice.requestKey);
  return {
    requestId: choice.requestKey,
    index: null,
    ...fallbackSelection,
    ...(request?.ownerId === ownerId && request.title === title ? {} : { awaitingRequest: awaiting }),
  };
}

export async function settleLogoOptions(deps: AppDeps, request: LogoResult): Promise<LogoResult> {
  if (request.status === 'fallback')
    return {
      ...request,
      reason: request.reason ?? (deps.config.newGameLogoWorkspace ? 'not_queued' : 'not_configured'),
    };
  if (request.status === 'failed') {
    const workspace = deps.config.newGameLogoWorkspace;
    if (!workspace) return { ...request, reason: 'not_configured' };
    const result = await readLogoReceipt(workspace, request.id);
    const reason = result.state === 'failed' ? result.reason : 'not_completed';
    return { ...request, reason };
  }
  if (request.status !== 'pending') return request;
  let active = ingestions.get(deps);
  if (!active) {
    active = new Map();
    ingestions.set(deps, active);
  }
  const existing = active.get(request.id);
  if (existing) return existing;
  const work = ingestLogoOptions(deps, request).finally(() => active.delete(request.id));
  active.set(request.id, work);
  return work;
}

async function ingestLogoOptions(deps: AppDeps, request: LogoRequest): Promise<LogoResult> {
  const workspace = deps.config.newGameLogoWorkspace;
  if (!workspace) return { ...finishPendingRequest(deps, request, 'failed'), reason: 'not_configured' };
  const expiresAt = generationDeadline(request);
  // A creator can return after the deadline and still use work the broker already finished.
  const result = await readLogoOptions(workspace, request.id);
  if (result.state === 'failed') return { ...finishPendingRequest(deps, request, 'failed'), reason: result.reason };
  // Each logo shows as soon as the broker publishes it, while the rest of the round is still rendering.
  if (result.state === 'ready' || result.images.length > (request.generated?.hashes.length ?? 0)) {
    const refs = await Promise.all(result.images.map((png) => deps.blobStore.put(png, 'image/png'))).catch(() => null);
    if (!refs)
      return Date.now() >= expiresAt && result.state === 'ready'
        ? { ...finishPendingRequest(deps, request, 'failed'), reason: 'storage_unavailable' }
        : request;
    // A broker restart can render the round again; options already shown keep their place.
    const known = request.generated?.hashes ?? [];
    const hashes = [...known, ...refs.slice(known.length).map(({ hash }) => hash)];
    const generated = { hashes, source: result.source };
    const status = result.state === 'ready' ? 'ready' : 'pending';
    deps.db.update(table).set({ status, generated }).where(eq(table.id, request.id)).run();
    if (status === 'ready') return { ...request, status, generated };
    request = { ...request, generated };
  }
  // The broker may still be publishing its images and receipt when the render deadline passes.
  if (Date.now() >= expiresAt + receiptGraceMs)
    return { ...finishPendingRequest(deps, request, 'failed'), reason: 'timed_out' };
  return request;
}

const logoMeta = (source: string) => ({ aiGenerated: true, source });

const previewPath = (id: string, index: number) => `/api/v1/new-game/logos/${id}/${index}.png`;

export function logoOptionsView(request: LogoResult) {
  const generated = request.generated;
  return {
    id: request.id,
    status: request.status === 'pending' ? 'pending' : generated ? 'ready' : 'failed',
    ...(!generated && request.status !== 'pending' ? { reason: request.reason ?? 'generation_failed' } : {}),
    options:
      generated?.hashes.map((_, index) => ({
        index,
        url: previewPath(request.id, index),
        meta: logoMeta(generated.source),
      })) ?? [],
  };
}

export async function logoBytes(deps: AppDeps, request: LogoRequest, index: number): Promise<Buffer> {
  if (!optionIndex.safeParse(index).success) throw new HttpError(404, 'logo_not_found');
  const hash = request.generated?.hashes[index];
  if (!hash) throw new HttpError(404, 'logo_not_found');
  const bytes = await readBlob(deps.blobStore, hash);
  if (!bytes) throw new HttpError(404, 'logo_not_found');
  return bytes;
}

const gameLogoFile = (id: string, index: number) => `${id}-${index}.png`;

function logoFallbacks(choice: LogoSelection): NonNullable<LogoSelection['fallbacks']> {
  return (
    choice.fallbacks ??
    (choice.fallbackRequestId ? [{ requestId: choice.fallbackRequestId, awaiting: choice.awaitingFallback }] : [])
  );
}

export function gameLogoRequests(deps: AppDeps, games: GameRow[]): Map<string, LogoRequest> {
  const ids = [
    ...new Set(
      games.flatMap(({ newGameLogo }) =>
        newGameLogo ? [newGameLogo.requestId, ...logoFallbacks(newGameLogo).map(({ requestId }) => requestId)] : [],
      ),
    ),
  ];
  if (!ids.length) return new Map();
  const rows = deps.db.select().from(table).where(inArray(table.id, ids)).all();
  return new Map(rows.map((row) => [row.id, row]));
}

function readyGameLogo(request: LogoRequest | undefined, index: number) {
  const generated = request?.generated;
  const hash = generated?.hashes[index];
  if (request && generated && hash)
    return { status: 'ready' as const, requestId: request.id, index, hash, source: generated.source };
}

export async function gameLogoSelection(deps: AppDeps, game: GameRow, requests?: ReadonlyMap<string, LogoRequest>) {
  const choice = game.newGameLogo;
  if (!choice) return undefined;
  const lookup = (id: string) => (requests ? requests.get(id) : findRequest(deps, id));
  async function resolve(id: string, index: number | null, awaiting: LogoSelection['awaitingRequest']) {
    const row = lookup(id);
    if (!row) {
      if (awaiting && Date.now() < awaiting.expiresAt) return { status: 'pending' as const };
      return undefined;
    }
    if (
      row.ownerId !== game.ownerId ||
      (awaiting && (row.title !== awaiting.title || Date.parse(row.createdAt) > awaiting.expiresAt))
    )
      return undefined;
    const request =
      index === null && row.status === 'pending' ? await settleLogoOptions(deps, row).catch(() => row) : row;
    return (
      readyGameLogo(request, index ?? 0) ?? (request.status === 'pending' ? { status: 'pending' as const } : undefined)
    );
  }
  const primary = await resolve(choice.requestId, choice.index, choice.awaitingRequest);
  if (primary) return primary;
  if (choice.index === null) {
    for (const { requestId, awaiting } of logoFallbacks(choice)) {
      if (requestId === choice.requestId) continue;
      const fallback = await resolve(requestId, null, awaiting);
      if (fallback) return fallback;
    }
  }
  return { status: 'failed' as const };
}

export async function gameLogoMedia(deps: AppDeps, game: GameRow, requests?: ReadonlyMap<string, LogoRequest>) {
  const logo = await gameLogoSelection(deps, game, requests);
  if (!logo) return {};
  if (logo.status !== 'ready') return { logoStatus: logo.status };
  return {
    logoUrl: `/api/v1/games/${encodeURIComponent(game.id)}/new-game-logo/${gameLogoFile(logo.requestId, logo.index)}`,
    logoMeta: logoMeta(logo.source),
  };
}

export async function gameLogoBytes(deps: AppDeps, game: GameRow, path: string): Promise<Buffer> {
  const selected = await gameLogoSelection(deps, game);
  if (selected?.status !== 'ready' || path !== gameLogoFile(selected.requestId, selected.index))
    throw new HttpError(404, 'logo_not_found');
  const bytes = await readBlob(deps.blobStore, selected.hash);
  if (!bytes) throw new HttpError(404, 'logo_not_found');
  return bytes;
}

export function logoImageResponse(bytes: Buffer): Response {
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'image/png',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
