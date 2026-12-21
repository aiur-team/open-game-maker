import { Readable } from 'node:stream';

import { AiurHttpError, type AiurClient, type ExecutorThreadMessage } from '@ogm/aiur-client';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { schema } from '@ogm/db';
import { ExecutorThreadElement, MAX_EXECUTOR_THREAD_ATTACHMENTS } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import { readBoundedBody } from '../app/read-body.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { instanceOwner, owner } from '../commands/core.js';
import { aiurOff } from '../app/aiur-switch.js';
import type { Actor } from '@ogm/policy';

import { actorFromPrincipal } from '../accounts/actor.js';
import { findVisibleGame } from '../games/games.js';
import { requirePrincipal } from '../app/principal.js';
import { elementContext } from './element-context.js';
import { configureExecutorThread } from './inbox-config.js';
import { holdsMedia, listMessages, sendMessage, THREAD_INFO, type StoredMedia } from './ogm-thread.js';

// The creator's conversation with the Executor (#854), on the core daemon's thread API (aiur-team/aiur#8034). Only the
// instance owner reaches it, as with the core Commands: the Executor is the owner's operator, not any creator's.
// The browser never calls aiur; attachments come back through this API by their opaque aiur id. While aiur is off the
// thread is the app's own (ogm-thread.ts), on the same wire shape.
export const prefix = '/api/v1';

export const setup = (deps: AppDeps) => configureExecutorThread(deps);

const PAGE_LIMIT = 100;
// How long a send waits for its answer before returning, so the web's pull right after shows the reply.
const ANSWER_WAIT_MS = 25_000;
const BLOB_HEX = /^[0-9a-f]{64}$/u;
const MEDIA_TYPE = /^(image|audio|video)\/[a-z0-9.+-]{1,60}$/u;
export const MAX_THREAD_UPLOAD_BYTES = 50 * 1024 * 1024;
const ATTACHMENT_ID = /^[A-Za-z0-9_-]{1,128}$/u;

const SendBody = z
  .object({
    text: z.string().trim().min(1).max(16000),
    client_request_id: z.string().regex(/^[A-Za-z0-9:_-]{1,100}$/u),
    // Where the creator was when they asked; the API names the game and its build from its own records.
    context: z
      .object({
        game_id: z.string().min(1).max(100).optional(),
        screen: z.string().min(1).max(300).optional(),
        // An element the owner pointed at from the chat bar (#2490): which library component, where, at what size,
        // in which web build. Free text is kept to one line without brackets so the note stays one bracketed line.
        element: ExecutorThreadElement.optional(),
      })
      .strict()
      .optional(),
    attachments: z
      .array(
        z
          .object({
            upload_id: z.string().min(1).max(128),
            kind: z.enum(['image', 'audio', 'video', 'screenshot']),
            mime_type: z.string().min(1).max(100),
          })
          .strict(),
      )
      .max(MAX_EXECUTOR_THREAD_ATTACHMENTS)
      .optional(),
  })
  .strict();

type ThreadMedia = { id: string; kind: 'image' | 'audio' | 'video'; mime: string | null; url: string };

export type ThreadMessage = Omit<ExecutorThreadMessage, 'attachments'> & { attachments: ThreadMedia[] };

function mediaKind(kind: string | null | undefined, mime: string | null | undefined): ThreadMedia['kind'] | null {
  const family = (mime ?? '').split('/')[0];
  if (kind === 'image' || kind === 'screenshot' || family === 'image') return 'image';
  if (kind === 'audio' || family === 'audio') return 'audio';
  if (kind === 'video' || family === 'video') return 'video';
  return null;
}

// aiur's media carry an opaque id; the app fetches each through this API. Anything else (a URL locator) is dropped:
// an operator message never needs one, and an Executor reply's files are always attachments.
function present(message: ExecutorThreadMessage): ThreadMessage {
  const attachments = message.attachments.flatMap((media): ThreadMedia[] => {
    const id = media.attachment_id ?? media.locator?.attachment_id;
    const kind = mediaKind(media.kind, media.mime_type);
    if (!id || !ATTACHMENT_ID.test(id) || !kind) return [];
    return [
      {
        id,
        kind,
        mime: media.mime_type ?? null,
        url: `/api/v1/me/executor/thread/attachments/${encodeURIComponent(id)}`,
      },
    ];
  });
  return { ...message, attachments };
}

function contextLine(deps: AppDeps, actor: Actor, context: z.output<typeof SendBody>['context']): string | null {
  if (!context) return null;
  const parts: string[] = [];
  if (context.game_id) {
    let game: ReturnType<typeof findVisibleGame> | undefined;
    try {
      game = findVisibleGame(deps.db, context.game_id, actor);
    } catch {
      game = undefined;
    }
    if (game) {
      parts.push(`game ${game.title}${game.slug ? ` (${game.slug})` : ''}`);
      const main = deps.db
        .select({ build: schema.branches.latestBuildId })
        .from(schema.branches)
        .where(and(eq(schema.branches.gameId, game.id), eq(schema.branches.name, 'main')))
        .get();
      if (main?.build) parts.push(`build ${main.build}`);
    }
  }
  if (context.screen) parts.push(`screen ${context.screen}`);
  if (context.element) parts.push(...elementContext(context.element));
  return parts.length === 0 ? null : `[Sent from Open Game Maker: ${parts.join(', ')}]`;
}

async function call<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof AiurHttpError && error.status === 409) throw new HttpError(409, 'executor_unavailable');
    if (error instanceof AiurHttpError && error.status === 413) throw new HttpError(413, 'attachment_too_large');
    if (error instanceof AiurHttpError && error.status === 404) throw new HttpError(404, 'not_found');
    throw new HttpError(502, 'core_daemon_unavailable');
  }
}

// Served from the app's own origin, so only media types ever render; anything else could run as a page.
function mediaResponse(body: ReadableStream, mime: string): Response {
  return new Response(body, {
    headers: {
      'content-type': mime,
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
}

// A send's uploads while aiur is off: blobs this API stored, of a media type.
async function storedMedia(
  deps: AppDeps,
  attachments: NonNullable<z.output<typeof SendBody>['attachments']>,
): Promise<StoredMedia[]> {
  return Promise.all(
    attachments.map(async (item) => {
      const ref = BLOB_HEX.test(item.upload_id) ? await deps.blobStore.head(`sha256:${item.upload_id}`) : null;
      const kind = mediaKind(item.kind, ref?.mime);
      if (!ref || !kind || !MEDIA_TYPE.test(ref.mime)) throw new HttpError(400, 'invalid_attachment');
      return { hash: ref.hash, kind, mime: ref.mime };
    }),
  );
}

async function ownMedia(deps: AppDeps, userId: string, id: string): Promise<Response> {
  if (!BLOB_HEX.test(id)) throw new HttpError(400, 'invalid_request');
  const hash = `sha256:${id}` as const;
  const file = holdsMedia(deps, userId, hash) ? await deps.blobStore.open(hash) : null;
  if (!file) throw new HttpError(404, 'not_found');
  const mime = file.ref.mime.split(';')[0]!.trim().toLowerCase();
  if (!MEDIA_TYPE.test(mime) || mime === 'image/svg+xml') throw new HttpError(404, 'not_found');
  return mediaResponse(Readable.toWeb(file.stream as Readable) as ReadableStream, mime);
}

export default new Hono<ApiBindings>()
  .get('/me/executor/thread', async (c) => {
    if (aiurOff(c.get('deps')) && instanceOwner(c)) return c.json(THREAD_INFO);
    const { client } = owner(c);
    return c.json(await call(() => client.executorThread(AbortSignal.timeout(5000))));
  })
  .get('/me/executor/thread/messages', async (c) => {
    const off = aiurOff(c.get('deps'));
    const owned = off ? instanceOwner(c) : undefined;
    const raw = c.req.query('after') ?? '0';
    if (!/^[0-9]{1,15}$/u.test(raw)) throw new HttpError(400, 'invalid_request');
    if (owned) return c.json(listMessages(c.get('deps'), owned, Number(raw), PAGE_LIMIT));
    const { client } = owner(c);
    const page = await call(() => client.executorThreadMessages(Number(raw), PAGE_LIMIT, AbortSignal.timeout(10000)));
    return c.json({
      messages: page.messages.map(present),
      next_after: page.next_after,
      queued: page.queued.map(present),
    });
  })
  .post('/me/executor/thread/messages', async (c) => {
    const deps = c.get('deps');
    if (aiurOff(deps)) {
      const userId = instanceOwner(c);
      const body = await parseBody(c, SendBody);
      const message = await sendMessage(
        deps,
        userId,
        {
          text: body.text,
          clientRequestId: body.client_request_id,
          context: body.context,
          contextLine: contextLine(deps, actorFromPrincipal(requirePrincipal(c, ['user'])), body.context),
          pointed: body.context?.element !== undefined,
          attachments: await storedMedia(deps, body.attachments ?? []),
        },
        ANSWER_WAIT_MS,
      );
      return c.json({ message }, 202);
    }
    const { client } = owner(c);
    const body = await parseBody(c, SendBody);
    const line = contextLine(deps, actorFromPrincipal(requirePrincipal(c, ['user'])), body.context);
    const message = await call(() =>
      client.sendExecutorThreadMessage(
        {
          text: line ? `${body.text}\n\n${line}` : body.text,
          client_request_id: `ogm:${body.client_request_id}`,
          ...(body.attachments?.length ? { attachments: body.attachments } : {}),
        },
        AbortSignal.timeout(15000),
      ),
    );
    return c.json({ message: present(message) }, 202);
  })
  .post('/me/executor/thread/uploads', async (c) => {
    const deps = c.get('deps');
    let client: AiurClient | null = null;
    if (aiurOff(deps)) instanceOwner(c);
    else client = owner(c).client;
    const type = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!MEDIA_TYPE.test(type) || type === 'image/svg+xml') throw new HttpError(415, 'unsupported_media_type');
    const length = c.req.header('content-length');
    if (length !== undefined && (!/^[0-9]+$/u.test(length) || Number(length) > MAX_THREAD_UPLOAD_BYTES))
      throw new HttpError(413, 'attachment_too_large');
    const bytes = await readBoundedBody(c.req.raw, MAX_THREAD_UPLOAD_BYTES, 'attachment_too_large');
    if (bytes.byteLength === 0) throw new HttpError(400, 'empty_attachment');
    let name = 'attachment';
    try {
      name =
        decodeURIComponent(c.req.header('x-file-name') ?? '')
          .replace(/[^\w. -]/gu, '')
          .slice(0, 100) || name;
    } catch {
      // A malformed name keeps the default.
    }
    if (!client) {
      const ref = await deps.blobStore.put(bytes, type);
      const kind = type.split('/')[0];
      return c.json({ upload_id: ref.hash.slice(7), kind, mime_type: type, byte_size: ref.bytes }, 201);
    }
    const upload = await call(() =>
      client.uploadExecutorThreadFile(new Blob([bytes.slice()], { type }), name, AbortSignal.timeout(60000)),
    );
    return c.json(upload, 201);
  })
  .get('/me/executor/thread/attachments/:attachmentId', async (c) => {
    const deps = c.get('deps');
    if (aiurOff(deps)) return ownMedia(deps, instanceOwner(c), c.req.param('attachmentId'));
    const { client } = owner(c);
    const id = c.req.param('attachmentId');
    if (!ATTACHMENT_ID.test(id)) throw new HttpError(400, 'invalid_request');
    const file = await call(() => client.executorThreadAttachment(id, AbortSignal.timeout(60000)));
    // Served from the app's own origin, so only media types ever render; anything else could run as a page.
    const mime = file.mime.split(';')[0]!.trim().toLowerCase();
    if (!MEDIA_TYPE.test(mime) || mime === 'image/svg+xml') {
      await file.body.cancel();
      throw new HttpError(502, 'unsupported_media_type');
    }
    return mediaResponse(file.body, mime);
  });
