import { randomUUID } from 'node:crypto';

import { schema } from '@ogm/db';
import { and, count, desc, eq, gte, inArray, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { readBlob } from '../build-chat/attachments.js';
import type { GameRow } from '../games/games.js';
import { enqueueLogoSheet, logoLookReferences, logoOptionCount, readLogoSheet } from './logo-broker.js';
import { logoWordmark } from './logo-wordmark.js';

const table = schema.newGameLogoRequests;
type LogoRequest = typeof table.$inferSelect;
type LogoSelection = NonNullable<GameRow['newGameLogo']>;
const requestId = z.uuid();
const optionIndex = z
  .number()
  .int()
  .min(0)
  .max(logoOptionCount * 2 - 1);
const isGenerated = (index: number) => index >= logoOptionCount;
const look = {
  lookId: z
    .string()
    .regex(/^[\w:-]{1,200}$/u)
    .optional(),
  vibe: z.string().trim().min(1).max(200).optional(),
};
export const logoRequestBody = z
  .object({ title: z.string().trim().min(1).max(120), refresh: z.boolean().optional(), ...look })
  .strict();
export const logoChoice = z.union([
  z.object({ requestId, index: optionIndex.optional() }).strict(),
  z.object(look).strict(),
]);
type LogoInput = z.infer<typeof logoRequestBody>;

const hourMs = 60 * 60 * 1000;
const generationTimeoutMs = 20 * 60 * 1000;
const receiptGraceMs = 5000;
const maxQueuedPerHour = 6;
const ingestions = new WeakMap<AppDeps, Map<string, Promise<LogoRequest>>>();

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
    id: randomUUID(),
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

export async function requestLogoOptions(deps: AppDeps, ownerId: string, input: LogoInput): Promise<LogoRequest> {
  const { newGameLogoWorkspace, assetsRoot } = deps.config;
  const configured = !!(newGameLogoWorkspace && assetsRoot && input.lookId);
  const request = deps.sqlite
    .transaction(() => {
      if (!input.refresh) {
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
      return { request: writeRequest(deps, ownerId, input, enqueue ? 'pending' : 'fallback'), enqueue };
    })
    .immediate();
  if (!request.enqueue || !newGameLogoWorkspace || !assetsRoot || !input.lookId)
    return settleLogoOptions(deps, request.request);
  try {
    const references = await logoLookReferences(assetsRoot, input.lookId);
    if (references.paths.length < 2) return finishPendingRequest(deps, request.request, 'fallback');
    await enqueueLogoSheet(newGameLogoWorkspace, {
      id: request.request.id,
      title: input.title,
      references,
      expiresAt: generationDeadline(request.request),
    });
    return request.request;
  } catch {
    return finishPendingRequest(deps, request.request, 'fallback');
  }
}

export function chooseGameLogo(
  deps: AppDeps,
  ownerId: string,
  title: string,
  choice: z.infer<typeof logoChoice> = {},
): LogoSelection {
  if ('requestId' in choice) {
    const logo = ownedLogoRequest(deps, ownerId, choice.requestId);
    if (logo.title !== title) throw new HttpError(409, 'logo_title_changed');
    if (choice.index !== undefined && isGenerated(choice.index) && !logo.generated)
      throw new HttpError(409, 'logo_options_pending');
    return { requestId: logo.id, index: choice.index ?? null };
  }
  // Direct Talk, rapid Skip, and older clients can create before the options endpoint returns.
  const input = { title, ...choice };
  const request = recentRequest(deps, ownerId, input) ?? writeRequest(deps, ownerId, input, 'fallback');
  return { requestId: request.id, index: null };
}

export function settleLogoOptions(deps: AppDeps, request: LogoRequest): Promise<LogoRequest> {
  if (request.status !== 'pending') return Promise.resolve(request);
  let active = ingestions.get(deps);
  if (!active) {
    active = new Map();
    ingestions.set(deps, active);
  }
  const existing = active.get(request.id);
  if (existing) return existing;
  const work = ingestLogoSheet(deps, request).finally(() => active.delete(request.id));
  active.set(request.id, work);
  return work;
}

async function ingestLogoSheet(deps: AppDeps, request: LogoRequest): Promise<LogoRequest> {
  const workspace = deps.config.newGameLogoWorkspace;
  if (!workspace) return finishPendingRequest(deps, request, 'failed');
  const expiresAt = generationDeadline(request);
  // A creator can return after the deadline and still use work the broker already finished.
  const result = await readLogoSheet(workspace, request.id);
  if (result.state === 'ready') {
    const refs = await Promise.all(result.images.map((png) => deps.blobStore.put(png, 'image/png'))).catch(() => null);
    if (!refs) return Date.now() >= expiresAt ? finishPendingRequest(deps, request, 'failed') : request;
    const generated = { hashes: refs.map(({ hash }) => hash), source: result.source };
    deps.db.update(table).set({ status: 'ready', generated }).where(eq(table.id, request.id)).run();
    return { ...request, status: 'ready', generated };
  }
  // The broker may still be publishing its image and receipt when the render deadline passes.
  if (result.state === 'failed' || Date.now() >= expiresAt + receiptGraceMs)
    return finishPendingRequest(deps, request, 'failed');
  return request;
}

function logoMeta(request: LogoRequest, index: number) {
  return isGenerated(index) && request.generated
    ? { aiGenerated: true, source: request.generated.source }
    : { aiGenerated: false, source: 'ogm-wordmark' };
}

const previewPath = (id: string, index: number) => `/api/v1/new-game/logos/${id}/${index}.png`;

export function logoOptionsView(request: LogoRequest) {
  const first = request.generated ? logoOptionCount : 0;
  return {
    id: request.id,
    status: request.status === 'pending' ? 'pending' : 'ready',
    options: Array.from({ length: logoOptionCount }, (_, offset) => {
      const index = first + offset;
      return { index, url: previewPath(request.id, index), meta: logoMeta(request, index) };
    }),
  };
}

export async function logoBytes(deps: AppDeps, request: LogoRequest, index: number): Promise<Buffer> {
  if (!optionIndex.safeParse(index).success) throw new HttpError(404, 'logo_not_found');
  if (!isGenerated(index))
    return logoWordmark(request.title, [request.lookId, request.vibe, request.id].join(':'), index);
  const hash = request.generated?.hashes[index - logoOptionCount];
  if (!hash) throw new HttpError(404, 'logo_not_found');
  const bytes = await readBlob(deps.blobStore, hash);
  if (!bytes) throw new HttpError(404, 'logo_not_found');
  return bytes;
}

const gameLogoFile = (id: string, index: number) => `${id}-${index}.png`;

export function gameLogoRequests(deps: AppDeps, games: GameRow[]): Map<string, LogoRequest> {
  const ids = [...new Set(games.flatMap(({ newGameLogo }) => (newGameLogo ? [newGameLogo.requestId] : [])))];
  if (!ids.length) return new Map();
  const rows = deps.db.select().from(table).where(inArray(table.id, ids)).all();
  return new Map(rows.map((row) => [row.id, row]));
}

export async function gameLogoMedia(deps: AppDeps, game: GameRow, requests?: ReadonlyMap<string, LogoRequest>) {
  const choice = game.newGameLogo;
  if (!choice) return {};
  const row = requests ? requests.get(choice.requestId) : findRequest(deps, choice.requestId);
  if (!row) return {};
  const request = choice.index === null ? await settleLogoOptions(deps, row).catch(() => row) : row;
  const index = choice.index ?? (request.generated ? logoOptionCount : 0);
  return {
    logoUrl: `/api/v1/games/${encodeURIComponent(game.id)}/new-game-logo/${gameLogoFile(request.id, index)}`,
    logoMeta: logoMeta(request, index),
    logoImage: undefined,
  };
}

export async function gameLogoBytes(deps: AppDeps, game: GameRow, path: string): Promise<Buffer> {
  const choice = game.newGameLogo;
  if (!choice) throw new HttpError(404, 'logo_not_found');
  const request = findRequest(deps, choice.requestId);
  const indices = choice.index === null ? [0, logoOptionCount] : [choice.index];
  const index = indices.find((candidate) => path === gameLogoFile(choice.requestId, candidate));
  if (!request || index === undefined) throw new HttpError(404, 'logo_not_found');
  return logoBytes(deps, request, index);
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
