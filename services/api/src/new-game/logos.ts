import { createHash, randomUUID } from 'node:crypto';

import { LOGO_IMAGE_TYPES, MAX_IMAGE_ATTACHMENT_BYTES } from '@ogm/contracts';
import type { BlobHash } from '@ogm/blob-store';
import { schema } from '@ogm/db';
import { and, count, desc, eq, gte, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { readBlob } from '../build-chat/attachments.js';
import { isStopped } from '../costs/stops.js';
import type { GameRow } from '../games/games.js';
import { calmRetryId, hasCalmMiddle } from './backgrounds.js';
import {
  enqueueLogoRequest,
  logoAssetReferences,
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
export type LogoRequest = typeof table.$inferSelect;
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
const imageChoice = z.object({ requestId, index: optionIndex }).strict();
const choiceText = z.string().trim().min(1).max(200);
// Kevin, 2026-12-20: "The prompt carries everything chosen so far".
const logoContext = z
  .object({
    genre: choiceText.optional(),
    world: choiceText.optional(),
    players: choiceText.optional(),
    sound: choiceText.optional(),
    assets: z
      .array(
        z.object({ id: z.string().regex(/^[\w:./@-]{1,300}$/u), name: z.string().trim().min(1).max(120) }).strict(),
      )
      .max(12)
      .optional(),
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
    // Kevin, 2026-12-20: the next message edits the current image, one of this creator's generated options.
    base: imageChoice.optional(),
    // The Logo and Background tabs each have their own conversation; a background is drawn for the current logo.
    kind: z.enum(['logo', 'background']).optional(),
    logo: imageChoice.optional(),
    context: logoContext.optional(),
    ...look,
  })
  .strict();
const maxQueuedPerHour = 6;
const fallbackChoices = {
  fallbackRequestId: requestId.optional(),
  fallbackRequestIds: z.array(requestId).max(maxQueuedPerHour).optional(),
  background: requestId.optional(),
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

export function generationDeadline(request: LogoRequest): number {
  return Date.parse(request.createdAt) + generationTimeoutMs * (1 + request.attempt);
}

const brokerId = (request: LogoRequest) => (request.attempt ? calmRetryId(request.id) : request.id);

export function findRequest(deps: AppDeps, id: string): LogoRequest | undefined {
  return deps.db.select().from(table).where(eq(table.id, id)).get();
}

export function ownedLogoRequest(deps: AppDeps, ownerIds: readonly string[], id: string): LogoRequest {
  if (!requestId.safeParse(id).success) throw new HttpError(404, 'logo_request_not_found');
  const request = findRequest(deps, id);
  if (!request || !ownerIds.includes(request.ownerId)) throw new HttpError(404, 'logo_request_not_found');
  return request;
}

function writeRequest(deps: AppDeps, ownerId: string, input: LogoInput, status: LogoRequest['status']): LogoRequest {
  const request: LogoRequest = {
    id: input.requestKey ?? randomUUID(),
    ownerId,
    title: input.title,
    lookId: input.lookId ?? null,
    vibe: input.vibe ?? null,
    kind: input.kind ?? 'logo',
    attempt: 0,
    createdAt: new Date().toISOString(),
    status,
    generated: null,
  };
  deps.db.insert(table).values(request).run();
  return request;
}

export function finishPendingRequest(deps: AppDeps, request: LogoRequest, status: 'failed' | 'fallback'): LogoRequest {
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
        eq(table.kind, input.kind ?? 'logo'),
        input.lookId ? eq(table.lookId, input.lookId) : isNull(table.lookId),
        input.vibe ? eq(table.vibe, input.vibe) : isNull(table.vibe),
      ),
    )
    .orderBy(desc(table.createdAt))
    .get();
}

/** The pack pictures and the creator's own images that go with one request. */
async function requestImages(deps: AppDeps, input: LogoInput, baseHash?: string, logoHash?: string) {
  const { assetsRoot } = deps.config;
  const none = { paths: [], cards: [] };
  const assetIds = input.context?.assets?.map(({ id }) => id) ?? [];
  const [lookArt, assetArt, upload, base, logo] = await Promise.all([
    assetsRoot && input.lookId ? logoLookReferences(assetsRoot, input.lookId) : none,
    assetsRoot && assetIds.length ? logoAssetReferences(assetsRoot, assetIds) : none,
    input.image && logoUploadPng(input.image.data),
    baseHash && readBlob(deps.blobStore, baseHash as BlobHash),
    logoHash && readBlob(deps.blobStore, logoHash as BlobHash),
  ]);
  if ((baseHash && !base) || (logoHash && !logo)) throw new HttpError(409, 'logo_base_unavailable');
  return {
    references: { paths: [...assetArt.paths, ...lookArt.paths], cards: [...assetArt.cards, ...lookArt.cards] },
    upload,
    base: base || undefined,
    logo: logo || undefined,
  };
}

function refusal(deps: AppDeps): LogoFailureReason | undefined {
  if (!deps.config.newGameLogoWorkspace) return 'not_configured';
  return isStopped(deps.db, 'images') ? 'paused_by_admin' : undefined;
}

export async function requestLogoOptions(deps: AppDeps, ownerId: string, input: LogoInput): Promise<LogoResult> {
  const { newGameLogoWorkspace } = deps.config;
  const kind = input.kind ?? 'logo';
  const imageHash = (choice: z.infer<typeof imageChoice> | undefined, of: LogoRequest['kind']) => {
    const row = choice && ownedLogoRequest(deps, [ownerId], choice.requestId);
    const hash = row?.kind === of ? row.generated?.hashes[choice!.index] : undefined;
    if (choice && !hash) throw new HttpError(409, 'logo_base_unavailable');
    return hash;
  };
  const baseHash = imageHash(input.base, kind);
  const logoHash = kind === 'background' ? imageHash(input.logo, 'logo') : undefined;
  const refused = refusal(deps);
  const request = deps.sqlite
    .transaction(() => {
      if (input.requestKey) {
        const existing = findRequest(deps, input.requestKey);
        if (existing) {
          if (
            existing.ownerId !== ownerId ||
            existing.title !== input.title ||
            existing.kind !== kind ||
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
      const countRecent = !refused
        ? (deps.db
            .select({ value: count() })
            .from(table)
            .where(
              and(
                eq(table.ownerId, ownerId),
                gte(table.createdAt, new Date(Date.now() - hourMs).toISOString()),
                ne(table.status, 'fallback'),
                ne(table.kind, 'background-portrait'),
              ),
            )
            .get()?.value ?? 0)
        : 0;
      const enqueue = !refused && countRecent < maxQueuedPerHour;
      const reason: LogoFailureReason | undefined = refused ?? (enqueue ? undefined : 'hourly_limit');
      const request: LogoResult = { ...writeRequest(deps, ownerId, input, enqueue ? 'pending' : 'fallback'), reason };
      return { request, enqueue };
    })
    .immediate();
  if (!newGameLogoWorkspace || refused || (!request.enqueue && !request.recover))
    return settleLogoOptions(deps, request.request);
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
      (Date.now() >= generationDeadline(request.request) ||
        (await logoSubmissionExists(newGameLogoWorkspace, brokerId(request.request))))
    )
      return settleLogoOptions(deps, request.request);
    const { references, upload, base, logo } = await requestImages(deps, input, baseHash, logoHash);
    await enqueueLogoRequest(newGameLogoWorkspace, {
      id,
      title: input.title,
      direction: {
        look: input.lookId ? logoLookDirection(input.lookId) : undefined,
        vibe: input.vibe,
        ...input.context,
        // Every picked asset in words; only those whose pack allows style-reference also go as pictures.
        assets: input.context?.assets?.map(({ name }) => name),
        messages: input.messages,
      },
      references,
      upload,
      base,
      plate: kind === 'background' ? { logo } : undefined,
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
  ownerIds: readonly string[],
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
    else if (ownerIds.includes(fallback.ownerId) && fallback.title === title) fallbacks.push({ requestId });
  }
  const fallbackSelection = {
    ...(fallbacks.length ? { fallbacks } : {}),
    ...(choice.background ? { background: chosenBackground(deps, ownerIds, choice.background) } : {}),
  };
  if ('requestId' in choice) {
    const logo = ownedLogoRequest(deps, ownerIds, choice.requestId);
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
    ...(request && ownerIds.includes(request.ownerId) && request.title === title ? {} : { awaitingRequest: awaiting }),
  };
}

function chosenBackground(deps: AppDeps, ownerIds: readonly string[], id: string): string {
  const background = ownedLogoRequest(deps, ownerIds, id);
  if (background.kind !== 'background' || !background.generated?.hashes[0])
    throw new HttpError(409, 'background_unavailable');
  return id;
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
  const plate = request.kind === 'background' ? 'landscape' : request.kind === 'background-portrait' && 'portrait';
  const result = await readLogoOptions(workspace, brokerId(request), plate);
  if (result.state === 'failed') return { ...finishPendingRequest(deps, request, 'failed'), reason: result.reason };
  const [first] = result.images;
  if (plate === 'landscape' && !request.attempt && first && !(await hasCalmMiddle(first))) {
    const retried = await retryBusyBackground(deps, workspace, request, first);
    if (retried) return retried;
  }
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
    // Core #3218: the receipt that names each kept option's bytes; the broker's receipt arrives with the ready reply.
    const provenance = hashes.map((hash, i) =>
      refs[i]?.hash === hash ? result.provenance[i] : request.generated?.provenance?.[i],
    );
    const generated = { hashes, source: result.source, provenance };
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

/** Kevin, 2026-12-20: "retry once if it fails": the busy background is edited to calm its middle. */
async function retryBusyBackground(deps: AppDeps, workspace: string, request: LogoRequest, image: Buffer) {
  if (isStopped(deps.db, 'images')) return undefined;
  const retry = { ...request, attempt: 1 };
  const claimed = deps.db
    .update(table)
    .set({ attempt: 1 })
    .where(and(eq(table.id, request.id), eq(table.attempt, 0), eq(table.status, 'pending')))
    .run();
  if (!claimed.changes) return findRequest(deps, request.id);
  try {
    await enqueueLogoRequest(workspace, {
      id: brokerId(retry),
      title: request.title,
      direction: {},
      references: { paths: [], cards: [] },
      base: image,
      plate: { calm: true },
      expiresAt: generationDeadline(retry),
    });
    return retry;
  } catch {
    // Keep the first render rather than lose the background.
    deps.db.update(table).set({ attempt: 0 }).where(eq(table.id, request.id)).run();
    return undefined;
  }
}

export const logoMeta = (source: string) => ({ aiGenerated: true, source });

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

/** The browser may keep the picture, but asks each time, so access is checked again and a kept one costs no bytes. */
export function logoImageResponse(bytes: Buffer, ifNoneMatch?: string): Response {
  const etag = `"${createHash('sha256').update(bytes).digest('hex')}"`;
  const headers = { 'Cache-Control': 'private, no-cache', ETag: etag, Vary: 'Cookie, Authorization' };
  // A proxy that compresses an answer marks its ETag weak (`W/`).
  if (ifNoneMatch?.replace(/^W\//u, '') === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(bytes), {
    headers: { ...headers, 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff' },
  });
}
