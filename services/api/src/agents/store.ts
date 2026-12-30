import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';

import {
  AGENT_IDLE_DAYS,
  AGENT_SIGN_IN_TTL_SEC,
  AGENT_TOKEN_PREFIX,
  AGENT_USER_CODE_ALPHABET,
  type AgentPollError,
  type AgentSignInDetails,
  type AgentSignInRequest,
  type AgentSummary,
  type AgentTokenResponse,
} from '@ogm/contracts/agents';
import { schema, type Db } from '@ogm/db';
import { and, desc, eq, gt, isNull, lt } from 'drizzle-orm';

import { stableId } from '../design/store.js';

export const POLL_INTERVAL_SEC = 5;
/** An agent that waits the full interval must never be refused because its request travelled faster than the last. */
const POLL_SLACK_MS = 1_000;
const IDLE_MS = AGENT_IDLE_DAYS * 24 * 60 * 60_000;
const TOUCH_INTERVAL_MS = 5 * 60_000;
/** An expired sign-in stays this long, so that a late poll still reads `expired_token`. */
const KEEP_EXPIRED_MS = 60 * 60_000;

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const letters = (count: number) =>
  Array.from({ length: count }, () => AGENT_USER_CODE_ALPHABET[randomInt(AGENT_USER_CODE_ALPHABET.length)]).join('');

type AgentRow = typeof schema.agents.$inferSelect;
export type LiveAgent = { id: string; userId: string; sessionToken: string; expiresAt: string };

export function startSignIn(db: Db, request: AgentSignInRequest, nowMs = Date.now()) {
  const deviceCode = `ogs1.${secret()}`;
  const userCode = `${letters(4)}-${letters(4)}`;
  db.delete(schema.agentSignIns)
    .where(lt(schema.agentSignIns.expiresAt, new Date(nowMs - KEEP_EXPIRED_MS).toISOString()))
    .run();
  db.insert(schema.agentSignIns)
    .values({
      id: randomUUID(),
      deviceCodeHash: hash(deviceCode),
      userCode,
      clientName: request.clientName,
      machineName: request.machineName,
      expiresAt: new Date(nowMs + AGENT_SIGN_IN_TTL_SEC * 1000).toISOString(),
      createdAt: new Date(nowMs).toISOString(),
    })
    .run();
  return { deviceCode, userCode };
}

const waiting = (userCode: string, nowMs: number) =>
  and(
    eq(schema.agentSignIns.userCode, userCode),
    isNull(schema.agentSignIns.approvedAt),
    isNull(schema.agentSignIns.refusedAt),
    gt(schema.agentSignIns.expiresAt, new Date(nowMs).toISOString()),
  );

/** A sign-in that still waits for its person; one that was answered or expired is as unknown as a wrong code. */
export function waitingSignIn(db: Db, userCode: string, nowMs = Date.now()): AgentSignInDetails | undefined {
  const row = db.select().from(schema.agentSignIns).where(waiting(userCode, nowMs)).get();
  return (
    row && {
      userCode: row.userCode,
      clientName: row.clientName,
      machineName: row.machineName,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    }
  );
}

/** The agent then has the full time again to fetch its credential. False when it is too late. */
export function approveSignIn(db: Db, userCode: string, userId: string, nowMs = Date.now()): boolean {
  return (
    db
      .update(schema.agentSignIns)
      .set({
        userId,
        approvedAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + AGENT_SIGN_IN_TTL_SEC * 1000).toISOString(),
      })
      .where(waiting(userCode, nowMs))
      .run().changes === 1
  );
}

export function refuseSignIn(db: Db, userCode: string, nowMs = Date.now()): boolean {
  return (
    db
      .update(schema.agentSignIns)
      .set({ refusedAt: new Date(nowMs).toISOString() })
      .where(waiting(userCode, nowMs))
      .run().changes === 1
  );
}

type NewAgent = Pick<AgentRow, 'userId' | 'clientName' | 'machineName' | 'kind'>;

/** The one place that makes a credential; it is returned here once, and only its hash is kept. */
function insertAgent(tx: Pick<Db, 'insert'>, agent: NewAgent, nowMs: number): AgentTokenResponse {
  const { userId, clientName, machineName, kind } = agent;
  const now = new Date(nowMs);
  const at = now.toISOString();
  const agentId = stableId('agt', now);
  const token = `${AGENT_TOKEN_PREFIX}${agentId}.${secret()}`;
  const sessionId = randomUUID();
  const expiresAt = new Date(nowMs + IDLE_MS);
  tx.insert(schema.session)
    .values({ id: sessionId, token: secret(), userId, expiresAt, createdAt: now, updatedAt: now })
    .run();
  tx.insert(schema.agents)
    .values({
      id: agentId,
      userId,
      clientName,
      machineName,
      kind,
      tokenHash: hash(token),
      sessionId,
      createdAt: at,
      lastSeenAt: at,
    })
    .run();
  return { token, agentId, expiresAt: expiresAt.toISOString() };
}

/** An access key (#4768): an agent that its person makes in the app, without a sign-in to approve. */
export const createKey = (db: Db, userId: string, name: string, nowMs = Date.now()): AgentTokenResponse =>
  db.transaction((tx) => insertAgent(tx, { userId, clientName: name, machineName: 'Access key', kind: 'key' }, nowMs), {
    behavior: 'immediate',
  });

/** One poll. The approved code buys one agent, once. */
export function exchangeDeviceCode(
  db: Db,
  deviceCode: string,
  nowMs = Date.now(),
): AgentTokenResponse | { error: AgentPollError } {
  const now = new Date(nowMs);
  const at = now.toISOString();
  return db.transaction(
    (tx) => {
      const row = tx
        .select()
        .from(schema.agentSignIns)
        .where(eq(schema.agentSignIns.deviceCodeHash, hash(deviceCode)))
        .get();
      if (!row || row.consumedAt) return { error: 'invalid_grant' };
      if (row.refusedAt) return { error: 'access_denied' };
      if (row.expiresAt <= at) return { error: 'expired_token' };
      const early =
        row.lastPolledAt !== null && nowMs - Date.parse(row.lastPolledAt) < POLL_INTERVAL_SEC * 1000 - POLL_SLACK_MS;
      const change = (set: Partial<typeof schema.agentSignIns.$inferInsert>) =>
        tx.update(schema.agentSignIns).set(set).where(eq(schema.agentSignIns.id, row.id)).run();
      change({ lastPolledAt: at });
      if (early) return { error: 'slow_down' };
      if (!row.approvedAt || !row.userId) return { error: 'authorization_pending' };

      change({ consumedAt: at });
      return insertAgent(tx, { ...row, userId: row.userId, kind: 'sign-in' }, nowMs);
    },
    { behavior: 'immediate' },
  );
}

const live = (nowMs: number) =>
  and(
    gt(schema.agents.lastSeenAt, new Date(nowMs - IDLE_MS).toISOString()),
    gt(schema.session.expiresAt, new Date(nowMs)),
  );

const expiry = (agent: Pick<AgentRow, 'lastSeenAt'>) => new Date(Date.parse(agent.lastSeenAt) + IDLE_MS).toISOString();

function findLive(db: Db, match: ReturnType<typeof eq>, nowMs: number): LiveAgent | undefined {
  const row = db
    .select({ agent: schema.agents, sessionToken: schema.session.token })
    .from(schema.agents)
    .innerJoin(schema.session, eq(schema.session.id, schema.agents.sessionId))
    .where(and(match, live(nowMs)))
    .get();
  return (
    row && {
      id: row.agent.id,
      userId: row.agent.userId,
      sessionToken: row.sessionToken,
      expiresAt: expiry(row.agent),
    }
  );
}

export const agentForToken = (db: Db, token: string, nowMs = Date.now()) =>
  findLive(db, eq(schema.agents.tokenHash, hash(token)), nowMs);
export const liveAgent = (db: Db, agentId: string, nowMs = Date.now()) =>
  findLive(db, eq(schema.agents.id, agentId), nowMs);

/** The agent whose session this is, live or not: such a session never counts as its user's own. */
export function agentOfSession(db: Db, sessionId: string): { id: string } | undefined {
  return db.select({ id: schema.agents.id }).from(schema.agents).where(eq(schema.agents.sessionId, sessionId)).get();
}

/** What the log calls an agent, one that ended included. */
export function agentName(db: Db, agentId: string): string | undefined {
  return db.select({ name: schema.agents.clientName }).from(schema.agents).where(eq(schema.agents.id, agentId)).get()
    ?.name;
}

/** Use keeps an agent signed in: it ends `AGENT_IDLE_DAYS` after the last one. */
export function touchAgent(db: Db, agentId: string, nowMs = Date.now()): void {
  const at = new Date(nowMs);
  db.transaction((tx) => {
    const touched = tx
      .update(schema.agents)
      .set({ lastSeenAt: at.toISOString() })
      .where(
        and(
          eq(schema.agents.id, agentId),
          lt(schema.agents.lastSeenAt, new Date(nowMs - TOUCH_INTERVAL_MS).toISOString()),
        ),
      )
      .returning({ sessionId: schema.agents.sessionId })
      .get();
    if (touched?.sessionId)
      tx.update(schema.session)
        .set({ expiresAt: new Date(nowMs + IDLE_MS), updatedAt: at })
        .where(eq(schema.session.id, touched.sessionId))
        .run();
  });
}

export function agentsForUser(db: Db, userId: string, nowMs = Date.now()): AgentSummary[] {
  return db
    .select({ agent: schema.agents })
    .from(schema.agents)
    .innerJoin(schema.session, eq(schema.session.id, schema.agents.sessionId))
    .where(and(eq(schema.agents.userId, userId), live(nowMs)))
    .orderBy(desc(schema.agents.lastSeenAt), desc(schema.agents.id))
    .all()
    .map(({ agent }) => ({
      agentId: agent.id,
      clientName: agent.clientName,
      machineName: agent.machineName,
      kind: agent.kind,
      createdAt: agent.createdAt,
      lastSeenAt: agent.lastSeenAt,
      expiresAt: expiry(agent),
    }));
}

/** Ends an agent by ending its session, and with it every play grant and file pass bound to that session. */
export function endAgent(db: Db, userId: string, agentId: string): boolean {
  const agent = db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.id, agentId), eq(schema.agents.userId, userId)))
    .get();
  if (!agent) return false;
  if (agent.sessionId) db.delete(schema.session).where(eq(schema.session.id, agent.sessionId)).run();
  return true;
}
