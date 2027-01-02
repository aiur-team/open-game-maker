import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { commitService } from '../app/commit-service.js';
import { HttpError } from '../app/errors.js';
import { hasInternalCredential } from '../app/internal-auth.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { parseEmailList } from '../auth/access.js';
import { authContextFor } from '../auth/routes.js';
import { qaAccountEmail, QA_ACCOUNT_ROLES } from '../auth/qa-accounts.js';
import { ensureQaAccount, provisionQaReviewGame } from './account.js';
import { ensureFixedQaAccount, mintQaSession } from './fixed-accounts.js';
import { healthSession } from './health-account.js';
import { runPinnedPreviewPlay } from './preview-play.js';
import { activeEnergyProbe, beginEnergyProbe, endEnergyProbe } from './energy-probe.js';
import { cardGames } from './cards.js';
import { deleteTicketFixtures, seedTicketFixtures } from './tickets.js';
import { deleteTicketChatFixtures, seedTicketChatFixture, ticketChatReport } from './ticket-chat.js';
import { deleteReviewFixtures, reviewFixtureReport, seedReviewFixtures } from './fixtures.js';
import { beginQaReviewDaemon, endQaReviewDaemon } from './daemon-lifecycle.js';
import { deleteVoiceFixtures, seedVoiceFixture, voiceFixtureReport } from './voice.js';
import { deleteQaNewGame, listNewQaGames, newGameQaReport } from './unprovisioned-games.js';
import { editTurnaroundTickets, recordTurnaroundStage } from './edit-turnaround.js';

// The host's QA routes (#859): the QA creator account and its session (`ops/bin/ogm-qa-session`), and the fixtures a
// prod review, voice and ticket chat checks (`gm qa review-e2e`, `gm qa voice-e2e`, `gm qa ticket-chat`) seed, read back and delete on the QA game. Only the internal token reaches
// them; a user session never does.
export const prefix = '/internal/qa';

const RUN = /^[a-z0-9-]{1,40}$/u;
const SessionBody = z.object({ email: z.string().email(), provisionReviewGame: z.literal(true).optional() }).strict();
const HealthSessionBody = z.object({ email: z.string().email(), role: z.enum(QA_ACCOUNT_ROLES) }).strict();
const PreviewPlayBody = z.object({ url: z.string().max(2048) }).strict();
const Base64 = z.string().min(1).max(4_000_000);
const RunBody = z.object({ run: z.string().regex(RUN) }).strict();
const DaemonLease = z.object({ lease: z.string().regex(/^[a-f0-9]{32}$/u) }).strict();
const FenceBody = z.object({ owner: z.string().regex(RUN) }).strict();
const DeleteNewGameBody = z
  .object({
    folder: z.string().regex(/^games\/[a-z0-9]+(?:-[a-z0-9]+)*$/u),
    jobs: z.array(z.string().min(1)).max(100),
    repo: z.string().regex(/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/u),
    tickets: z
      .array(
        z
          .object({
            jobId: z.string().min(1),
            key: z.string().min(1),
            repo: z.string().min(1),
            issue: z.number().int().positive(),
          })
          .strict(),
      )
      .max(100),
    sessions: z.array(z.object({ id: z.string().min(1), jobId: z.string().min(1) }).strict()).max(100),
    remoteClean: z.literal(true),
    daemonStopped: z.literal(true),
    fenceOwner: z.string().regex(RUN),
  })
  .strict()
  .refine((body) => new Set(body.jobs).size === body.jobs.length);
const ChatFixtureBody = z.object({ run: z.string().regex(RUN), still: Base64 }).strict();
const FixturesBody = z
  .object({ run: z.string().regex(RUN), media: z.object({ still: Base64, clip: Base64, audio: Base64 }).strict() })
  .strict();
const ReviewFixturesBody = FixturesBody.extend({
  daemonLease: z
    .string()
    .regex(/^[a-f0-9]{32}$/u)
    .optional(),
});

const TurnaroundQuery = z.object({ since: z.iso.datetime() }).strict();

// Persist the edit-turnaround stages that no other table records (`gm qa edit-turnaround`, #3311).
export function setup(deps: AppDeps): void {
  deps.events.on('turnaround.stage', (event) => recordTurnaroundStage(deps.db, event));
}

function requireOperator(c: Context<ApiBindings>): void {
  if (!hasInternalCredential(c)) throw new HttpError(401, 'unauthenticated');
}

function requireReviewLease(c: Context<ApiBindings>): void {
  const active = c.get('deps').qaReviewDaemonLease;
  const supplied = c.req.header('x-ogm-qa-daemon-lease');
  if ((active !== undefined || supplied !== undefined) && (!supplied || supplied !== active))
    throw new HttpError(409, 'qa_daemon_lease_unavailable');
}

function run(c: Context<ApiBindings>): string {
  const value = c.req.param('run') ?? '';
  if (!RUN.test(value)) throw new HttpError(400, 'qa_run_invalid');
  return value;
}

async function commitQa(
  deps: AppDeps,
  method: 'GET' | 'POST' | 'DELETE',
  action: 'create-fence' | 'create-audit',
  id: string,
  owner?: string,
) {
  if (!/^g_[A-Za-z0-9_-]{1,126}$/u.test(id)) throw new HttpError(400, 'qa_game_invalid');
  const commit = commitService(deps);
  if (!commit) throw new HttpError(409, 'qa_commit_service_unavailable');
  const response = await fetch(`${commit.baseUrl}/internal/qa/${action}/${encodeURIComponent(id)}`, {
    method,
    headers: { authorization: `Bearer ${commit.token}`, 'content-type': 'application/json' },
    ...(owner ? { body: JSON.stringify({ owner }) } : {}),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!response?.ok) throw new HttpError(409, 'qa_commit_service_unavailable');
  const value = (await response.json().catch(() => null)) as unknown;
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new HttpError(502, 'qa_commit_response_invalid');
  return value as { ready?: unknown; released?: unknown; terminal?: unknown };
}

export default new Hono<ApiBindings>()
  .get('/edit-turnaround', (c) => {
    requireOperator(c);
    const { since } = parseQuery(c, TurnaroundQuery);
    c.header('cache-control', 'no-store');
    return c.json({ tickets: editTurnaroundTickets(c.get('deps').db, new Date(since)) });
  })
  .get('/energy-budget', (c) => {
    requireOperator(c);
    c.header('cache-control', 'no-store');
    return c.json({ active: activeEnergyProbe(c.get('deps').db) });
  })
  .post('/energy-budget/begin', (c) => {
    requireOperator(c);
    const active = beginEnergyProbe(c.get('deps').db);
    return c.json({ id: active.id });
  })
  .post('/energy-budget/end', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, z.object({ id: z.uuid() }).strict());
    endEnergyProbe(c.get('deps').db, body.id);
    return c.body(null, 204);
  })
  .post('/create-fence/:id', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, FenceBody);
    const id = c.req.param('id');
    const deps = c.get('deps');
    if (!/^g_qa-fence-probe-[a-z0-9-]{1,40}$/u.test(id)) newGameQaReport(deps.db, id, deps.config);
    const result = await commitQa(deps, 'POST', 'create-fence', id, body.owner);
    if (typeof result.ready !== 'boolean') throw new HttpError(502, 'qa_commit_response_invalid');
    return c.json({ ready: result.ready });
  })
  .delete('/create-fence/:id', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, FenceBody);
    const result = await commitQa(c.get('deps'), 'DELETE', 'create-fence', c.req.param('id'), body.owner);
    if (result.released !== true) throw new HttpError(502, 'qa_commit_response_invalid');
    return c.json({ released: true });
  })
  .get('/create-audit/:id', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    newGameQaReport(deps.db, c.req.param('id'), deps.config);
    const result = await commitQa(deps, 'GET', 'create-audit', c.req.param('id'));
    if (typeof result.terminal !== 'boolean') throw new HttpError(502, 'qa_commit_response_invalid');
    return c.json({ terminal: result.terminal });
  })
  .get('/cards', async (c) => {
    requireOperator(c);
    c.header('cache-control', 'no-store');
    return c.json({ games: await cardGames(c.get('deps'), c.req.raw.headers) });
  })
  .get('/new-games', (c) => {
    requireOperator(c);
    c.header('cache-control', 'no-store');
    const deps = c.get('deps');
    return c.json({
      games: listNewQaGames(deps.db, deps.config),
      instanceRepo: `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`,
      plannerChildrenParked: true,
    });
  })
  .get('/new-games/:id', (c) => {
    requireOperator(c);
    c.header('cache-control', 'no-store');
    const deps = c.get('deps');
    return c.json(newGameQaReport(deps.db, c.req.param('id'), deps.config));
  })
  .delete('/new-games/:id', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, DeleteNewGameBody);
    const deps = c.get('deps');
    newGameQaReport(deps.db, c.req.param('id'), deps.config);
    const fence = await commitQa(deps, 'POST', 'create-fence', c.req.param('id'), body.fenceOwner);
    if (fence.ready !== true) throw new HttpError(409, 'qa_create_fence_not_ready');
    deleteQaNewGame(deps.db, c.req.param('id'), body, deps.config);
    return c.json({ status: 'deleted' });
  })
  .post('/session', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, SessionBody);
    const deps = c.get('deps');
    const auth = authContextFor(deps);
    if (!auth) throw new HttpError(503, 'auth_unavailable');
    const account = {
      email: body.email,
      appOrigin: deps.config.appOrigin,
      maintainers: parseEmailList(auth.env.OGM_MAINTAINER_EMAILS),
      log: deps.log,
    };
    c.header('cache-control', 'no-store');
    // The second maker starts without a game: it copies one or makes its own.
    if (body.email === qaAccountEmail('maker-2', deps.config.appOrigin)) {
      const second = ensureFixedQaAccount(deps.db, { ...account, role: 'maker-2' });
      const session = await mintQaSession(deps.db, auth.auth, second.userId, deps.log, { agentProof: true });
      return c.json({ ...second, ...session });
    }
    const state = ensureQaAccount(deps.db, account);
    if (body.provisionReviewGame) await provisionQaReviewGame(deps, state);
    const session = await mintQaSession(deps.db, auth.auth, state.userId, deps.log, { agentProof: true });
    return c.json({ userId: state.userId, email: state.email, gameId: state.gameId, ...session });
  })
  .post('/health-session', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, HealthSessionBody);
    const deps = c.get('deps');
    const auth = authContextFor(deps);
    if (!auth) throw new HttpError(503, 'auth_unavailable');
    const session = await healthSession(deps.db, auth.auth, {
      ...body,
      appOrigin: deps.config.appOrigin,
      maintainers: parseEmailList(auth.env.OGM_MAINTAINER_EMAILS),
      log: deps.log,
    });
    c.header('cache-control', 'no-store');
    return c.json(session);
  })
  .post('/preview-play', bodyLimit({ maxSize: 4096 }), async (c) => {
    requireOperator(c);
    const { url } = await parseBody(c, PreviewPlayBody);
    c.header('cache-control', 'no-store');
    return c.json(await runPinnedPreviewPlay(c.get('deps'), url, c.req.raw.signal));
  })
  .post('/review-fixtures', bodyLimit({ maxSize: 12_000_000 }), async (c) => {
    requireOperator(c);
    const body = await parseBody(c, ReviewFixturesBody);
    const deps = c.get('deps');
    if (body.daemonLease !== undefined) {
      if (body.daemonLease !== deps.qaReviewDaemonLease || !deps.qaReviewDaemon)
        throw new HttpError(409, 'qa_daemon_lease_unavailable');
    } else if (deps.qaReviewDaemonLease !== undefined) throw new HttpError(409, 'qa_daemon_already_running');
    const bytes = (value: string) => new Uint8Array(Buffer.from(value, 'base64'));
    const seeded = await seedReviewFixtures(
      deps,
      body.run,
      {
        still: bytes(body.media.still),
        clip: bytes(body.media.clip),
        audio: bytes(body.media.audio),
      },
      body.daemonLease ? deps.qaReviewDaemon : undefined,
      body.daemonLease,
    );
    return c.json(seeded, 201);
  })
  .post('/review-daemon', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, DaemonLease);
    await beginQaReviewDaemon(c.get('deps'), body.lease);
    return c.json({ status: 'started' }, 201);
  })
  .delete('/review-daemon', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, DaemonLease);
    await endQaReviewDaemon(c.get('deps'), body.lease);
    return c.json({ status: 'stopped' });
  })
  .get('/review-fixtures/:run', async (c) => {
    requireOperator(c);
    return c.json(await reviewFixtureReport(c.get('deps'), run(c)));
  })
  .delete('/review-fixtures', (c) => {
    requireOperator(c);
    requireReviewLease(c);
    deleteReviewFixtures(c.get('deps'));
    return c.json({ status: 'deleted' });
  })
  .delete('/review-fixtures/:run', (c) => {
    requireOperator(c);
    requireReviewLease(c);
    deleteReviewFixtures(c.get('deps'), run(c));
    return c.json({ status: 'deleted' });
  })
  .post('/ticket-fixtures', bodyLimit({ maxSize: 12_000_000 }), async (c) => {
    requireOperator(c);
    const body = await parseBody(c, FixturesBody);
    const bytes = (value: string) => new Uint8Array(Buffer.from(value, 'base64'));
    const seeded = await seedTicketFixtures(c.get('deps'), body.run, {
      still: bytes(body.media.still),
      clip: bytes(body.media.clip),
      audio: bytes(body.media.audio),
    });
    return c.json(seeded, 201);
  })
  .delete('/ticket-fixtures', (c) => {
    requireOperator(c);
    deleteTicketFixtures(c.get('deps'));
    return c.json({ status: 'deleted' });
  })
  .delete('/ticket-fixtures/:run', (c) => {
    requireOperator(c);
    deleteTicketFixtures(c.get('deps'), run(c));
    return c.json({ status: 'deleted' });
  })
  // The ticket chat check (#1417): seeded, read back for what reached the QA boundary, deleted.
  .post('/ticket-chat-fixtures', bodyLimit({ maxSize: 6_000_000 }), async (c) => {
    requireOperator(c);
    const body = await parseBody(c, ChatFixtureBody);
    const still = new Uint8Array(Buffer.from(body.still, 'base64'));
    return c.json(await seedTicketChatFixture(c.get('deps'), body.run, still), 201);
  })
  .get('/ticket-chat-fixtures/:run', (c) => {
    requireOperator(c);
    c.header('cache-control', 'no-store');
    return c.json(ticketChatReport(c.get('deps'), run(c)));
  })
  .delete('/ticket-chat-fixtures', (c) => {
    requireOperator(c);
    deleteTicketChatFixtures(c.get('deps'));
    return c.json({ status: 'deleted' });
  })
  .delete('/ticket-chat-fixtures/:run', (c) => {
    requireOperator(c);
    deleteTicketChatFixtures(c.get('deps'), run(c));
    return c.json({ status: 'deleted' });
  })
  // The voice E2E's build chat (#879): seeded, read back for the stored transcript, deleted.
  .post('/voice-fixtures', async (c) => {
    requireOperator(c);
    const body = await parseBody(c, RunBody);
    return c.json(seedVoiceFixture(c.get('deps'), body.run), 201);
  })
  .get('/voice-fixtures/:run', (c) => {
    requireOperator(c);
    return c.json(voiceFixtureReport(c.get('deps'), run(c)));
  })
  .delete('/voice-fixtures', (c) => {
    requireOperator(c);
    deleteVoiceFixtures(c.get('deps'));
    return c.json({ status: 'deleted' });
  })
  .delete('/voice-fixtures/:run', (c) => {
    requireOperator(c);
    deleteVoiceFixtures(c.get('deps'), run(c));
    return c.json({ status: 'deleted' });
  });
