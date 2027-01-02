import { EditorContext, Id, MAX_CHAT_ATTACHMENTS, MAX_IMAGE_ATTACHMENT_BYTES } from '@ogm/contracts';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { readBoundedBody } from '../app/read-body.js';
import { displayName } from '../build-chat/attachments.js';
import { carryChatImages } from '../build-chat/routes.js';
import { requireNotStopped } from '../costs/stops.js';
import { authorizedGame, isCurrentGameEditor } from '../games/authorize.js';
import { hasOwnerRights } from '../games/review-admin.js';
import { requireUsableAssets } from './attached-assets.js';
import { requireMeteredDispatch } from '../gameplay/policy.js';
import { AdmissionRefused, admit } from '../jobs/admission.js';
import { allowJobCreate } from '../jobs/rate-limit.js';
import type { JobRow } from '../jobs/repo.js';
import { isEnergyProbe } from '../qa/energy-probe.js';
import { resourceOrigin } from '../app/browser-origins.js';
import { ConversationAnswer, WorkProposal, type GameConversationScope, type TurnImage } from './adapter.js';
import { changeInputs, changeReport, keptParts, reportsOn, taskFrom } from './change.js';
import { configureGameConversation } from './config.js';
import { creatorEditStatus, fileCreatorEdit } from './creator-edit.js';
import { GAME_VIEW } from './headless.js';
import { hasNoLimit, requireDailyRoom, requireRate } from './limits.js';
import {
  answeringTurnIds,
  beginTurn,
  claimAnswer,
  history,
  latestRunning,
  presentTurn,
  readTurn,
  recentTurns,
  saveAdmissionError,
  saveAnswer,
  saveChanged,
  saveJob,
  saveProposal,
  saveStop,
  threadKey,
  turnContext,
  type Turn,
} from './store.js';
import { claimUploads, storeUpload, toAttachment, turnUploads, uploadBytes } from './uploads.js';
import { canonicalBranch, conversationTask, taskFacts } from './task-context.js';
import { resumeTaskAnswers } from './task-turns.js';
import { inTurn } from './turn-order.js';

export const prefix = '/api/v1';
// The API's route scan calls this once at boot: `OGM_GAME_CONVERSATION=on` installs the headless answer path.
export const setup = (deps: AppDeps) => {
  configureGameConversation(deps);
  resumeTaskAnswers(deps);
};

const path = '/games/:gameId/conversation/messages';
const uploadsPath = '/games/:gameId/conversation/uploads';
const scopeQuery = {
  branch: z.string().min(1).max(128).optional(),
  job: z.string().min(1).max(128).optional(),
};
const readQuery = z.object({ ...scopeQuery, after: z.coerce.number().int().nonnegative().default(0) }).strict();
const sendQuery = z.object(scopeQuery).strict();
const messageBody = z
  .object({
    requestId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/u),
    message: z.string().max(16_000),
    context: EditorContext.optional(),
    /** The page can change settings itself. An older one would show the reply and change nothing. */
    changes: z.literal(true).optional(),
    /** The page can also change placed things with the editor's own actions (#4482). */
    things: z.literal(true).optional(),
    /** The page can show what an answer points at, as buttons under it (#4461). */
    show: z.literal(true).optional(),
    /** What the app sent before `context`. An app older than this server must still get its messages through. */
    view: z.unknown().optional(),
    attachments: z.array(Id).min(1).max(MAX_CHAT_ATTACHMENTS).optional(),
  })
  .strict()
  .refine((body) => body.message.trim().length > 0 || body.attachments !== undefined)
  .refine((body) => new Set(body.attachments ?? []).size === (body.attachments?.length ?? 0));
// Per-turn deadline (#3429): the backends' fallback and the parse retry all fit inside it.
const TURN_TIMEOUT_MS = 60_000;
const ANSWER_LEASE_MS = 2 * TURN_TIMEOUT_MS + 15_000;
const RECENT_TURNS = 10;
// Turns this process is answering, held from the model call until the reply is saved: a repeat of the same request
// waits for that reply instead of asking the model again.
const answeringByApp = new WeakMap<AppDeps, Map<string, Promise<void>>>();
// Job states in which "stop" still has something to stop.
const RUNNING = ['queued', 'admitted', 'filed', 'running', 'paused_budget'] as const;

function threadFor(c: Context<ApiBindings>, branch: string | undefined, jobId: string | undefined) {
  const deps = c.get('deps');
  c.header('Cache-Control', 'private, no-store');
  const principal = requirePrincipal(c, ['user']);
  const expectedUserId = c.req.header('x-ogm-expected-user-id');
  if (expectedUserId !== undefined && expectedUserId !== principal.userId)
    throw new HttpError(409, 'conversation_account_changed');
  if (jobId !== undefined && branch === undefined) throw new HttpError(400, 'conversation_job_branch_required');
  const game = authorizedGame(c, branch === undefined ? 'game.play' : 'game.edit');
  // Never fall back to a transport that creates a backing issue.
  const adapter = deps.gameConversation;
  if (!deps.config.gameConversationEnabled || !adapter) throw new HttpError(503, 'conversation_unavailable');
  let scope: GameConversationScope;
  let task: JobRow | undefined;
  if (branch === undefined) {
    if (!game.publishedReleaseId) throw new HttpError(404, 'conversation_release_not_found');
    scope = { kind: 'play', releaseId: game.publishedReleaseId };
  } else {
    if (!isCurrentGameEditor(deps, game, principal)) throw new HttpError(403, 'forbidden');
    if (jobId !== undefined) {
      // A task thread has the finished task's history in its model context, for the owner and administrators only.
      if (!hasOwnerRights(deps, game, principal)) throw new HttpError(403, 'conversation_owner_only');
      const selected = conversationTask(deps, game.id, branch, jobId);
      task = selected.job;
      scope = { kind: 'edit', branch: selected.branch };
    } else {
      scope = { kind: 'edit', branch: canonicalBranch(deps, game.id, branch) };
    }
  }
  const thread = {
    gameId: game.id,
    userId: principal.userId,
    scope: task ? `job:${task.id}` : scope.kind === 'edit' ? `edit:${scope.branch}` : `play:${scope.releaseId}`,
  };
  return { deps, principal, game, scope, thread, adapter, task };
}

// Only the game's owner and administrators get an agent reply in its editor or play chat: members with an edit or play
// grant can still read their own thread, but never start a model call. Each person has their own thread and pays for it.
function requireOwner({ deps, game, principal }: ReturnType<typeof threadFor>) {
  if (!hasOwnerRights(deps, game, principal)) throw new HttpError(403, 'conversation_owner_only');
}

// A sent message in the editor can start work, so it takes the same fresh creator sign-in as the job routes.
function requireFreshCreator(c: Context<ApiBindings>, { principal, scope }: ReturnType<typeof threadFor>) {
  if (scope.kind !== 'edit') return;
  if (principal.capability !== 'creator') throw new HttpError(403, 'forbidden');
  if (!c.get('agentAuthenticated')) throw new HttpError(401, 'fresh_sign_in_required');
}

// Thumbnails load from the blob route, which lets only the uploader, while they have the owner's rights, read them.
const present = (deps: AppDeps, turn: Turn, origin: string) =>
  presentTurn(
    turn,
    creatorEditStatus(deps.db, turn.id),
    turnUploads(deps.db, turn.id).map((upload) => ({
      ...toAttachment(upload),
      url: new URL(`/blobs/sha256/${upload.blobHash.slice('sha256:'.length)}`, origin).href,
    })),
  );

/** The work this thread's chat started that has not finished: what "stop" would stop. */
function runningWork(deps: AppDeps, thread: ReturnType<typeof threadFor>['thread']) {
  const turn = latestRunning(deps.db, thread, RUNNING);
  if (!turn?.jobId || !turn.proposalJson) return undefined;
  return { jobId: turn.jobId, title: WorkProposal.parse(JSON.parse(turn.proposalJson)).plan.title };
}

/**
 * The owner's change request on main starts its work as the answer is saved (Kevin 2026-12-20: no confirm step). One
 * job per turn: admission is keyed `chat:<turn>`, so a retry, a second process or a late resend finds the same job. A
 * refusal (allowance, rate) stays on the turn and is said in the chat; it is not retried.
 */
async function startWork(c: Context<ApiBindings>, ctx: ReturnType<typeof threadFor>, turn: Turn): Promise<Turn> {
  const { deps, principal, game, scope, thread } = ctx;
  if (
    !turn.proposalJson ||
    turn.jobId ||
    turn.admissionError ||
    scope.kind !== 'edit' ||
    scope.branch !== 'main' ||
    !hasOwnerRights(deps, game, principal)
  )
    return turn;
  if (!allowJobCreate(deps, principal.userId)) {
    saveAdmissionError(deps.db, thread, turn.id, 'rate_limited');
    return readTurn(deps.db, thread, turn.id)!;
  }
  const proposal = WorkProposal.parse(JSON.parse(turn.proposalJson));
  // The worker gets the facts the turn was sent with. The labels in them are for the reply's wording only.
  const open = turnContext(turn);
  const plan = open ? { ...proposal.plan, context: { ...open, names: undefined } } : proposal.plan;
  let jobId: string;
  try {
    ({ jobId } = await admit(
      {
        db: deps.db,
        sqlite: deps.sqlite,
        events: deps.events,
        qaEnergyProbe: isEnergyProbe(c, principal.userId),
        defaults: {
          dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
          creatorJobLimit: deps.config.creatorJobLimit,
          defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
          resetZone: deps.config.resetZoneDefault,
        },
      },
      {
        ...proposal,
        plan,
        gameId: thread.gameId,
        branchId: scope.branch,
        start: 'now',
        idempotencyKey: `chat:${turn.id}`,
      },
      actorFromPrincipal(principal),
    ));
  } catch (error) {
    if (error instanceof AdmissionRefused) {
      /* Only for minerals does the chat say when it can start: the other limits have no sheet. */
      const { error: code, resetsAt } = error.body;
      saveAdmissionError(deps.db, thread, turn.id, code, code === 'energy_limit_reached' ? resetsAt : null);
      return readTurn(deps.db, thread, turn.id)!;
    }
    // Anything else is said in the chat too: the reply alone would claim work that never started.
    deps.log({ event: 'conversation_start_error', gameId: thread.gameId, error: (error as Error).name });
    saveAdmissionError(deps.db, thread, turn.id, error instanceof HttpError ? error.code : 'start_failed');
    return readTurn(deps.db, thread, turn.id)!;
  }
  const saved = saveJob(deps.db, thread, turn.id, jobId);
  carryChatImages(deps, {
    jobId,
    creatorId: principal.userId,
    messageId: `m_${turn.id}`,
    text: turn.message.trim() || 'Image attached.',
    images: turnUploads(deps.db, turn.id),
  });
  return saved;
}

// An owner's change request on their own game's main branch files its ticket at once (no confirm step), only where
// the host turns chat filing on: a chat answer alone never creates work (#3429); the work seam (#3432) owns filing.
async function fileOwnerEdit(ctx: ReturnType<typeof threadFor>, turn: Turn) {
  const { deps, principal, game, scope } = ctx;
  if (
    !deps.config.chatFilesEdits ||
    !turn.proposalJson ||
    turn.jobId ||
    scope.kind !== 'edit' ||
    scope.branch !== 'main' ||
    !hasOwnerRights(deps, game, principal)
  )
    return turn;
  const proposal = WorkProposal.parse(JSON.parse(turn.proposalJson));
  await fileCreatorEdit(deps, game, turn, proposal.plan.title);
  // Ticket filing lives outside the turn table. Publish its receipt on the history cursor so a reloaded chat
  // observes settlement. A failed filing stays retryable with the original request ID.
  const ticket = creatorEditStatus(deps.db, turn.id);
  if (ticket && ticket.number !== null) saveAdmissionError(deps.db, ctx.thread, turn.id, null);
  return turn;
}

// A host with chat filing on files a ticket; every other host starts the job itself.
async function settle(c: Context<ApiBindings>, ctx: ReturnType<typeof threadFor>, turn: Turn) {
  const { deps, game, scope, thread } = ctx;
  if (turn.admissionError || turn.jobId || creatorEditStatus(deps.db, turn.id)?.number) return turn;
  if (turn.proposalJson && !turn.jobId && scope.kind === 'edit' && scope.branch === 'main') {
    if (!game.githubOwner || !game.githubRepo || !game.slug) {
      saveAdmissionError(deps.db, thread, turn.id, 'game_not_ready');
      return readTurn(deps.db, thread, turn.id)!;
    }
  }
  if (ctx.deps.config.chatFilesEdits) return fileOwnerEdit(ctx, turn);
  return startWork(c, ctx, turn);
}

async function refreshPrincipal(c: Context<ApiBindings>, userId: string): Promise<void> {
  const sessionId = c.get('sessionId');
  c.set('sessionId', undefined);
  c.set('agentAuthenticated', false);
  for (const resolve of c.get('deps').registry.principalResolvers) {
    const principal = await resolve(c);
    if (!principal) continue;
    if (
      principal.kind !== 'user' ||
      principal.userId !== userId ||
      principal.platformRole === 'qa' ||
      (sessionId && c.get('sessionId') !== sessionId)
    )
      throw new HttpError(403, 'forbidden');
    c.set('principal', principal);
    return;
  }
  throw new HttpError(403, 'forbidden');
}

export default new Hono<ApiBindings>()
  .get(path, (c) => {
    const { branch, job, after } = parseQuery(c, readQuery);
    const { deps, thread, game, principal, scope, adapter } = threadFor(c, branch, job);
    if (scope.kind === 'edit' && hasOwnerRights(deps, game, principal)) adapter.expect?.(principal.userId);
    const { changes, answering } = deps.sqlite.transaction(() => ({
      changes: history(deps.db, thread, after),
      answering: answeringTurnIds(deps.db, thread, ANSWER_LEASE_MS, answeringByApp.get(deps)),
    }))();
    const origin = resourceOrigin(deps.config, c.req.raw);
    // Upsert by turn id; its original seq remains the display order.
    const messages = changes.map(({ turn }) => present(deps, turn, origin));
    // `takes` says which newer fields a send may carry: an older server refuses the whole message with one.
    const takes = deps.config.gameConversationChanges ? ['context', 'changes', 'things', 'show'] : ['context'];
    return c.json({ messages, nextAfter: changes.at(-1)?.cursor ?? after, answering, takes });
  })
  .post(uploadsPath, async (c) => {
    const { branch, job } = parseQuery(c, sendQuery);
    const ctx = threadFor(c, branch, job);
    requireOwner(ctx);
    requireFreshCreator(c, ctx);
    requireMeteredDispatch(c);
    const { deps, principal, thread } = ctx;
    const name = displayName(c.req.header('x-file-name'), 'image');
    if (!hasNoLimit(deps, principal)) {
      if (name === GAME_VIEW) requireRate(deps, 'views', principal.userId);
      requireRate(deps, 'pictures', principal.userId);
    }
    const type = (c.req.header('content-type') ?? '').split(';', 1)[0]!.trim().toLowerCase();
    if (!type.startsWith('image/')) throw new HttpError(415, 'unsupported_attachment_type');
    const length = c.req.header('content-length');
    if (length !== undefined && (!/^[0-9]+$/u.test(length) || Number(length) > MAX_IMAGE_ATTACHMENT_BYTES))
      throw new HttpError(413, 'attachment_too_large');
    const bytes = await readBoundedBody(c.req.raw, MAX_IMAGE_ATTACHMENT_BYTES, 'attachment_too_large');
    if (bytes.byteLength === 0) throw new HttpError(400, 'empty_attachment');
    const upload = await storeUpload(deps.db, deps.blobStore, thread, {
      name,
      bytes,
    });
    return c.json(toAttachment(upload), 201);
  })
  .post(path, async (c) => {
    const { branch, job } = parseQuery(c, sendQuery);
    const ctx = threadFor(c, branch, job);
    requireOwner(ctx);
    requireFreshCreator(c, ctx);
    requireMeteredDispatch(c);
    const { deps, principal, scope, thread, adapter } = ctx;
    const { requestId, message, context, changes, things, show, attachments = [] } = await parseBody(c, messageBody);
    const noLimit = hasNoLimit(deps, principal);
    requireRate(deps, noLimit ? 'burst' : 'messages', principal.userId);
    requireUsableAssets(deps.db, message, { gameId: thread.gameId, userId: principal.userId });
    const origin = resourceOrigin(deps.config, c.req.raw);
    // The turn and its images are stored together: a refused image stores no turn. Nor does a new message at a limit:
    // the chat gives it back to its sender.
    const turn = deps.sqlite.transaction(() => {
      const begun = beginTurn(deps.db, thread, requestId, message, context);
      if (begun.message !== message) throw new HttpError(409, 'conversation_request_conflict');
      claimUploads(deps.db, thread, begun.id, attachments);
      if (!begun.reply && !answeringByApp.get(deps)?.has(begun.id)) {
        requireNotStopped(deps.db, 'agents');
        requireDailyRoom(deps, begun, noLimit);
      }
      return begun;
    })();
    if (turn.reply) return c.json(present(deps, await settle(c, ctx, turn), origin));
    let answering = answeringByApp.get(deps);
    if (!answering) answeringByApp.set(deps, (answering = new Map()));
    const earlier = answering.get(turn.id);
    if (earlier) {
      await earlier;
      const done = readTurn(deps.db, thread, turn.id);
      if (!done?.reply) throw new HttpError(502, 'conversation_reply_unavailable');
      return c.json(present(deps, await settle(c, ctx, done), origin));
    }
    // Reserved before any model call: an answer another API process started may still be spending.
    // The lease covers waiting for the thread's previous turn as well as this turn's own answer.
    if (!claimAnswer(deps.db, thread, turn.id, ANSWER_LEASE_MS))
      throw new HttpError(409, 'conversation_turn_in_progress');
    let release!: () => void;
    answering.set(turn.id, new Promise<void>((resolve) => (release = resolve)));
    try {
      return await inTurn(deps, threadKey(thread), answerTurn);
    } finally {
      answering.delete(turn.id);
      release();
    }

    async function answerTurn() {
      const running = scope.kind === 'edit' ? runningWork(deps, thread) : undefined;
      const images: TurnImage[] = [];
      for (const upload of turnUploads(deps.db, turn.id)) {
        const bytes = await uploadBytes(deps.blobStore, upload);
        if (bytes) images.push({ name: upload.name, mime: upload.mime, bytes });
      }
      const open = turnContext(turn);
      const canChange = changes && scope.kind === 'edit' && scope.branch === 'main' && !ctx.task;
      const inputs = await changeInputs(deps, thread.gameId, open, canChange, { things, show });
      let answer: z.output<typeof ConversationAnswer>;
      try {
        answer = ConversationAnswer.parse(
          await adapter.answer({
            threadKey: threadKey(thread),
            turnId: turn.id,
            gameId: thread.gameId,
            scope,
            message: turn.message,
            sentAt: turn.sentAt,
            recent: recentTurns(deps.db, thread, turn.seq, RECENT_TURNS),
            ...(ctx.task ? { task: taskFacts(deps, ctx.task) } : {}),
            ...(open ? { context: open } : {}),
            ...inputs.asked,
            ...(images.length ? { images } : {}),
            ...(running ? { running: running.title } : {}),
            signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
          }),
        );
        if (answer.proposal && JSON.stringify(answer.proposal).length > 32_000)
          throw new Error('conversation_proposal_too_large');
      } catch {
        throw new HttpError(502, 'conversation_reply_unavailable');
      }
      // The provider may take time. Check that the caller still has access to this exact thread.
      await refreshPrincipal(c, principal.userId);
      const current = threadFor(c, branch, job);
      requireOwner(current);
      if (
        current.thread.scope !== thread.scope ||
        (scope.kind === 'edit' && current.scope.kind === 'edit' && scope.branch !== current.scope.branch)
      )
        throw new HttpError(409, 'conversation_scope_changed');
      // A stop answer never also starts work, whether or not anything was running.
      const canStartWork = current.scope.kind === 'edit' && current.scope.branch === 'main';
      const kept = canStartWork ? keptParts(deps, thread.gameId, inputs, open, answer) : {};
      const said = answer.stop ? { reply: answer.reply } : answer;
      let saved = saveAnswer(deps.db, thread, turn.id, said, canStartWork, kept);
      if (answer.stop && running) saved = saveStop(deps.db, thread, turn.id, running.jobId);
      return c.json(present(deps, await settle(c, current, saved), origin));
    }
  })
  .post(`${path}/:turnId/change`, async (c) => {
    const { branch } = parseQuery(c, z.object({ branch: z.string().min(1).max(128) }).strict());
    const ctx = threadFor(c, branch, undefined);
    requireOwner(ctx);
    const { deps, principal, thread } = ctx;
    const report = await parseBody(c, changeReport);
    const turn = readTurn(deps.db, thread, c.req.param('turnId'));
    if (!turn?.changeJson) throw new HttpError(404, 'conversation_change_not_found');
    const origin = resourceOrigin(deps.config, c.req.raw);
    if ('changed' in report) {
      if (!reportsOn(turn, report.changed)) throw new HttpError(409, 'conversation_change_conflict');
      return c.json(present(deps, saveChanged(deps.db, thread, turn.id, report.changed), origin));
    }
    // This starts work, as a message can.
    requireFreshCreator(c, ctx);
    requireMeteredDispatch(c);
    requireRate(deps, hasNoLimit(deps, principal) ? 'burst' : 'messages', principal.userId);
    const asked = saveProposal(deps.db, thread, turn.id, taskFrom(turn));
    return c.json(present(deps, await settle(c, ctx, asked), origin));
  });
