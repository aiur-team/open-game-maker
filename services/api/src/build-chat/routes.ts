import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';

import { ChatPostBody, ChatSinceQuery, Id, type ChatMessagesPage } from '@ogm/contracts';
import { resourceOrigin } from '../app/browser-origins.js';
import { HttpError } from '../app/errors.js';
import { aiurOff } from '../app/aiur-switch.js';
import { principalMiddleware, requirePrincipal } from '../app/principal.js';
import { readBoundedBody } from '../app/read-body.js';
import type { ChatJob } from '../app/registry.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { authorizedChatJob, requireDraftChatOpen } from './authorization.js';
import { createMirror, type Mirror } from './aiur-mirror.js';
import {
  attachmentLimit,
  attachmentType,
  claimAttachments,
  displayName,
  messageAttachments,
  storeAttachment,
  toChatAttachment,
  writeAttachmentInbox,
} from './attachments.js';
import { loadOutboxHandlers } from './outbox-handlers.js';
import { createOutboxRelay } from './outbox-relay.js';
import { createProgressPoller } from './progress-poller.js';
import {
  getChatRow,
  insertChatRow,
  latestSequence,
  listSince,
  newMessageId,
  shownInChat,
  shownText,
  toMessage,
  type ChatRow,
} from './store.js';
import { createChatHub, formatChatFrame, type ChatHub } from './stream.js';
import { hasNoLimit, requireRate } from '../game-conversation/limits.js';
import { answerTask, getsTaskAnswer } from '../game-conversation/task-turns.js';
import { allowsMeteredDispatch } from '../gameplay/policy.js';
import { getNarrationRenderer } from '../narration/render.js';
import { acceptDraftMessage } from '../new-game/draft-turns.js';
import { authorizeChatJobAccess } from './authorization.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { guardExternalChat } from '../external-games/admission.js';

export const prefix = '/api/v1/jobs';

const POSTS_PER_MINUTE = 30;
const UPLOADS_PER_MINUTE = 20;

type ChatRuntime = {
  hub: ChatHub;
  mirror: Mirror;
  posts: Map<string, number[]>;
  uploads: Map<string, number[]>;
};
const runtimes = new WeakMap<AppDeps, ChatRuntime>();

export function getChatRuntime(deps: AppDeps): ChatRuntime {
  const runtime = runtimes.get(deps);
  if (!runtime) throw new Error('build chat context was not set up');
  return runtime;
}

// The relay and poller start only when configured: a workspaces root for the relay, a period for the poller.
export function setup(deps: AppDeps): void {
  if (runtimes.has(deps)) return;
  const hub = createChatHub();
  const publish = (jobId: string) => hub.publish(jobId);
  const jobs = () => deps.registry.chatJobs;
  const clientFor = () => deps.registry.aiurClientFor;
  const toAiur = createMirror({
    sqlite: deps.sqlite,
    jobs,
    clientFor,
    runner: () => deps.registry.workRunner,
    blobStore: deps.blobStore,
    publish,
    log: deps.log,
  });
  // A New Game draft's message is answered here, not sent to a ticket (#3435).
  const mirror: Mirror = {
    mirror: (id) => (acceptDraftMessage(deps, id) ? Promise.resolve() : toAiur.mirror(id)),
    flushPending: toAiur.flushPending,
  };
  runtimes.set(deps, { hub, mirror, posts: new Map(), uploads: new Map() });

  const flush = (jobId: string) =>
    mirror.flushPending(jobId).catch((error: unknown) => {
      deps.log({ event: 'chat-mirror-error', jobId, error: (error as Error).name });
    });
  deps.events.on('job.changed', ({ jobId }) => void flush(jobId));

  if (deps.config.chatPollMs !== undefined && !aiurOff(deps)) {
    createProgressPoller({ sqlite: deps.sqlite, jobs, clientFor, publish, log: deps.log, flushPending: flush }).start(
      deps.config.chatPollMs,
    );
  }

  const root = deps.config.builderWorkspacesRoot;
  if (root === undefined) {
    deps.log({ event: 'chat-relay-disabled', missing: 'OGM_BUILDER_WORKSPACES_ROOT' });
    return;
  }
  void loadOutboxHandlers()
    .then((handlers) => {
      const narration = getNarrationRenderer(deps);
      createOutboxRelay({
        root,
        sqlite: deps.sqlite,
        handlers,
        jobs,
        log: deps.log,
        context: (jobId, workspaceRoot) => ({
          jobId,
          workspaceRoot,
          db: deps.db,
          sqlite: deps.sqlite,
          blobStore: deps.blobStore,
          ...(narration ? { renderNarration: (lines) => narration.renderLines(lines) } : {}),
          publish,
          notify: (trigger) => deps.events.emit('notify', trigger),
          log: deps.log,
          appOwnsQuestions: async () => aiurOff(deps) || !(await jobs()?.get(jobId))?.aiur,
        }),
      }).start();
    })
    .catch((error: unknown) => deps.log({ event: 'outbox-relay-error', stack: (error as Error).stack }));
}

// `?since=` wins; otherwise a reconnecting EventSource's Last-Event-ID.
function sinceOf(c: Context<ApiBindings>): number {
  const { since } = parseQuery(c, ChatSinceQuery);
  if (c.req.query('since') !== undefined) return since;
  const lastId = c.req.header('last-event-id');
  return lastId !== undefined && /^[0-9]{1,15}$/.test(lastId) ? Number(lastId) : since;
}

function allow(window: Map<string, number[]>, key: string, limit: number, now = Date.now()): boolean {
  const recent = (window.get(key) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= limit) {
    window.set(key, recent);
    return false;
  }
  recent.push(now);
  window.set(key, recent);
  return true;
}

/** The app's own key for a message, so that sending it again is not a second message (#3890). */
function messageIdFrom(c: Context<ApiBindings>): string {
  const key = c.req.header('idempotency-key');
  if (key === undefined) return newMessageId();
  const id = Id.safeParse(`m_${key}`);
  if (!id.success) throw new HttpError(400, 'invalid_request');
  return id.data;
}

// Creator rows carry their attachments; other rows never do, so they skip the lookup.
function messageOf(deps: AppDeps, row: ChatRow, origin: string) {
  const attachments = row.actor === 'creator' ? messageAttachments(deps.sqlite, row.id).map(toChatAttachment) : [];
  return toMessage({ ...row, text: shownText(deps.sqlite, row) }, origin, attachments);
}

function chatStream(c: Context<ApiBindings>, job: ChatJob, since: number) {
  const deps = c.get('deps');
  const origin = resourceOrigin(deps.config, c.req.raw);
  const userId = requirePrincipal(c, ['user']).userId;
  const headers = new Headers(c.req.raw.headers);
  const auth = new Hono<ApiBindings>();
  auth.use(async (context, next) => {
    context.set('deps', deps);
    context.set('statement', c.get('statement'));
    await next();
  });
  auth.use(principalMiddleware());
  auth.get('/', (context) => {
    const principal = requirePrincipal(context, ['user']);
    if (principal.userId !== userId) return context.body(null, 403);
    if (!isReviewAdmin(deps, principal)) authorizeChatJobAccess(context, job);
    return context.body(null, 204);
  });
  const allowed = async () => {
    try {
      return (await auth.request('http://127.0.0.1/', { headers })).ok;
    } catch {
      return false;
    }
  };
  const runtime = getChatRuntime(deps);
  if (!runtime.hub.canSubscribe(job.jobId)) throw new HttpError(503, 'too_many_streams');

  return streamSSE(c, async (stream) => {
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    stream.onAbort(finish);
    let cursor = since;
    const watermark = latestSequence(deps.sqlite, job.jobId);
    let chain = stream.write(`event: replay-boundary\ndata: ${watermark}\n\n`).then(() => {});
    // Serial: each pass drains every row past the cursor, so wake-ups never reorder or repeat rows.
    const pump = () => {
      chain = chain
        .then(async () => {
          for (;;) {
            if (!(await allowed())) {
              finish();
              return;
            }
            const rows = listSince(deps.sqlite, job.jobId, cursor);
            if (rows.length === 0) return;
            for (const row of rows) {
              if (shownInChat(row)) {
                if (!(await allowed())) {
                  finish();
                  return;
                }
                const message = await messageOf(deps, row, origin);
                if (!(await allowed())) {
                  finish();
                  return;
                }
                await stream.write(formatChatFrame(row.seq, message));
              }
              cursor = row.seq;
            }
          }
        })
        .catch(finish);
    };

    const unsubscribe = runtime.hub.subscribe(job.jobId, pump);
    const keepalive = setInterval(() => {
      chain = chain
        .then(async () => {
          if (!(await allowed())) {
            finish();
            return;
          }
          await stream.write(': ping\n\n');
        })
        .catch(finish);
    }, 25_000);
    keepalive.unref();
    pump();

    try {
      await finished;
    } finally {
      clearInterval(keepalive);
      unsubscribe();
    }
  });
}

export default new Hono<ApiBindings>()
  .get('/:jobId/chat', async (c) => {
    const job = await authorizedChatJob(c, true);
    return chatStream(c, job, sinceOf(c));
  })
  .get('/:jobId/chat/messages', async (c) => {
    const job = await authorizedChatJob(c, true);
    const since = sinceOf(c);
    const deps = c.get('deps');
    const origin = resourceOrigin(deps.config, c.req.raw);
    const rows = listSince(deps.sqlite, job.jobId, since);
    const page: ChatMessagesPage = {
      messages: await Promise.all(rows.filter(shownInChat).map((row) => messageOf(deps, row, origin))),
      last_seq: rows.at(-1)?.seq ?? since,
    };
    return c.json(page);
  })
  .post('/:jobId/chat/attachments', async (c) => {
    const job = await authorizedChatJob(c);
    const deps = c.get('deps');
    const runtime = getChatRuntime(deps);
    if (!allow(runtime.uploads, job.jobId, UPLOADS_PER_MINUTE)) throw new HttpError(429, 'rate_limited');
    const type = attachmentType(c.req.header('content-type'));
    const limit = attachmentLimit(type);
    const length = c.req.header('content-length');
    if (length !== undefined && (!/^[0-9]+$/.test(length) || Number(length) > limit)) {
      throw new HttpError(413, 'attachment_too_large');
    }
    const bytes = await readBoundedBody(c.req.raw, limit, 'attachment_too_large');
    if (bytes.byteLength === 0) throw new HttpError(400, 'empty_attachment');
    const row = await storeAttachment(deps.sqlite, deps.blobStore, {
      jobId: job.jobId,
      creatorId: requirePrincipal(c, ['user']).userId,
      type,
      name: displayName(c.req.header('x-file-name'), type === 'image' ? 'image' : 'file'),
      bytes,
    });
    return c.json(toChatAttachment(row), 201);
  })
  .post('/:jobId/chat', async (c) => {
    const job = await authorizedChatJob(c);
    const body = await parseBody(c, ChatPostBody);
    const deps = c.get('deps');
    const runtime = getChatRuntime(deps);
    const id = messageIdFrom(c);
    const known = getChatRow(deps.sqlite, id);
    if (known) {
      // Sent again because the answer got lost. It is stored and on its way already.
      if (known.jobId !== job.jobId || known.actor !== 'creator') throw new HttpError(409, 'message_exists');
      return c.json(await messageOf(deps, known, resourceOrigin(deps.config, c.req.raw)));
    }
    if (!allow(runtime.posts, job.jobId, POSTS_PER_MINUTE)) throw new HttpError(429, 'rate_limited');
    const principal = requirePrincipal(c, ['user']);
    const { userId } = principal;
    // Playing never spends model time, so a message from a game's own page is delivered but gets no answer here.
    const answered = allowsMeteredDispatch(c) && getsTaskAnswer(deps, userId, job.jobId);
    // An answer costs as much here as in the game's other chats, so a page that sends by itself waits here too.
    if (answered && hasNoLimit(deps, principal)) requireRate(deps, 'burst', userId);

    const { row, attachments } = deps.sqlite.transaction(() => {
      requireDraftChatOpen(deps.db, job.jobId);
      guardExternalChat(deps.db, job.jobId);
      const attached =
        body.attachments === undefined
          ? []
          : claimAttachments(deps.sqlite, {
              ids: body.attachments,
              jobId: job.jobId,
              creatorId: userId,
              messageId: id,
            });
      const inserted = insertChatRow(deps.sqlite, {
        id,
        jobId: job.jobId,
        actor: 'creator',
        kind: 'text',
        ...(body.text === undefined ? {} : { text: body.text }),
        ...(body.spoken ? { spoken: true } : {}),
        mirrorState: 'pending',
        ...(job.aiur ? { aiur: { ticket: job.aiur.ticket } } : {}),
      });
      return { row: inserted.row!, attachments: attached };
    })();
    runtime.hub.publish(job.jobId);
    // The inbox copy runs before the mirror so the files are in place when the worker reads the message naming them.
    const delivered =
      attachments.length === 0
        ? Promise.resolve()
        : writeAttachmentInbox(deps, job.jobId, attachments).then(
            () => undefined,
            (error: unknown) => {
              deps.log({ event: 'attachment-inbox-error', jobId: job.jobId, error: (error as Error).name });
            },
          );
    void delivered
      .then(() => runtime.mirror.mirror(row.id))
      .catch((error: unknown) => {
        deps.log({ event: 'chat-mirror-error', jobId: job.jobId, error: (error as Error).name });
      });
    const answering = answered ? answerTask(deps, userId, row) : undefined;
    const message = await toMessage(row, resourceOrigin(deps.config, c.req.raw), attachments.map(toChatAttachment));
    // `answering` is the id of the reply on its way, so the chat can show one is coming.
    return c.json({ ...message, ...(answering ? { answering } : {}) }, 201);
  });

/**
 * Puts the creator's private-chat message and its images into the job the message started (#2973), as their own chat
 * message, so the worker gets the images the same way as ones attached in the job's chat. Once per message: the ids
 * are the chat's own, so a retry inserts nothing.
 */
export function carryChatImages(
  deps: AppDeps,
  input: {
    jobId: string;
    creatorId: string;
    messageId: string;
    text: string;
    images: { id: string; name: string; blobHash: string; bytes: number }[];
  },
): void {
  if (input.images.length === 0) return;
  const { row, inserted, attachments } = deps.sqlite.transaction(() => {
    const { row, inserted } = insertChatRow(deps.sqlite, {
      id: input.messageId,
      jobId: input.jobId,
      actor: 'creator',
      kind: 'text',
      text: input.text.slice(0, 8000),
      mirrorState: 'pending',
    });
    if (!inserted) return { row, inserted, attachments: [] };
    const at = new Date().toISOString();
    const insert = deps.sqlite.prepare(
      `INSERT OR IGNORE INTO build_chat_attachments
       (id, job_id, creator_id, message_id, kind, name, mime, blob_hash, bytes, created_at)
       VALUES (?, ?, ?, ?, 'image', ?, 'image/webp', ?, ?, ?)`,
    );
    for (const image of input.images)
      insert.run(image.id, input.jobId, input.creatorId, input.messageId, image.name, image.blobHash, image.bytes, at);
    return { row, inserted, attachments: messageAttachments(deps.sqlite, input.messageId) };
  })();
  const runtime = runtimes.get(deps);
  if (!inserted || !row || !runtime) return;
  runtime.hub.publish(input.jobId);
  void writeAttachmentInbox(deps, input.jobId, attachments)
    .catch((error: unknown) => {
      deps.log({ event: 'attachment-inbox-error', jobId: input.jobId, error: (error as Error).name });
    })
    .then(() => runtime.mirror.mirror(row.id))
    .catch((error: unknown) => {
      deps.log({ event: 'chat-mirror-error', jobId: input.jobId, error: (error as Error).name });
    });
}
