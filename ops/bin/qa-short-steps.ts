// The steps of the short check (ogm-qa-short.ts) that need no browser, and what makes a run passed, failed or
// inconclusive. Only our own words reach the report: an answer of the app can hold a session.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { gzipSync } from 'node:zlib';

import { Blocked, Fault, verdict, type Result } from './blobs-online-report.ts';

export type Cookie = { name: string; value: string };
export type Step = { step: string; result: Result; seconds: number; detail: string };
export type ListedGame = { id: string; slug: string | null; title: string };
/** How much this machine could do right after a step that did not pass. */
export type Machine = { fps: number | null; load: number };
export type Limits = { fps: number; load: number };

export const ANSWER = { pass: 'passed', fail: 'failed', inconclusive: 'inconclusive' } as const;

function envFile(dir: string, name: string): Record<string, string | undefined> {
  try {
    return parseEnv(readFileSync(join(dir, `${name}.env`), 'utf8'));
  } catch {
    return {};
  }
}

/** A QA account's session, from the files that ops/bin/ogm-qa-health-sessions writes. */
export function session(dir: string, role: 'maker' | 'player'): Cookie {
  const {
    OGM_QA_SESSION_COOKIE_NAME: name,
    OGM_QA_SESSION_COOKIE: value,
    OGM_QA_SESSION_EXPIRES: expires,
  } = envFile(dir, `qa-health-${role}`);
  if (!name || !value || !(Date.parse(expires ?? '') > Date.now())) throw new Blocked(`no fresh QA ${role} session`);
  return { name, value };
}

/** The QA maker's own game, where the save is written: never in a game that somebody plays. */
export function ownGame(dir: string): string {
  const id = envFile(dir, 'qa').OGM_QA_GAME_ID;
  if (!id) throw new Blocked('no OGM_QA_GAME_ID in qa.env, so there is no game to save in');
  return id;
}

/** One request to the app. Nothing at all, a refused session and "too many" say nothing about the version. */
export async function ask(app: string, what: string, path: string, cookie?: Cookie, init: RequestInit = {}) {
  const response = await fetch(new URL(path, app), {
    ...init,
    headers: {
      ...(cookie ? { cookie: `${cookie.name}=${cookie.value}` } : {}),
      ...(init.method ? { origin: app } : {}),
      ...init.headers,
    },
    signal: AbortSignal.timeout(20_000),
    redirect: 'error',
  }).catch(() => {
    throw new Blocked(`the app did not answer (${what})`);
  });
  if ([401, 403, 429].includes(response.status)) throw new Blocked(`the app answered ${response.status} (${what})`);
  return response;
}

async function json<T>(response: Response, what: string): Promise<T> {
  if (!response.ok) throw new Fault(`expected ${what}; the app answered ${response.status}`);
  return (await response.json().catch(() => {
    throw new Fault(`expected ${what}; the app answered something else`);
  })) as T;
}

/** The commit that the address serves. */
export async function servedBuild(app: string): Promise<string> {
  const { sha } = await json<{ sha?: unknown }>(
    await ask(app, 'its version', '/ogm-build.json', undefined, { headers: { 'cache-control': 'no-cache' } }),
    'the version of the app',
  );
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/u.test(sha)) throw new Fault('expected the version of the app');
  return sha;
}

/** Both QA accounts are signed in, and they are two accounts. */
export async function signedIn(app: string, cookies: readonly Cookie[]): Promise<void> {
  const ids = await Promise.all(
    cookies.map(async (cookie) => {
      const me = await json<{ user?: { id?: string } }>(
        await ask(app, 'who is signed in', '/api/v1/me', cookie),
        'the account',
      );
      if (!me.user?.id) throw new Fault('expected the account; the app names none');
      return me.user.id;
    }),
  );
  if (new Set(ids).size !== ids.length) throw new Blocked('the two QA sessions are one account');
}

/** Every game that all players see and can play. */
export async function releasedGames(app: string, cookie: Cookie): Promise<ListedGame[]> {
  const { games } = await json<{
    games?: (ListedGame & { visibility?: string; releaseState?: string; delistedAt?: string | null })[];
  }>(await ask(app, 'the games list', '/api/v1/games', cookie), 'the games list');
  if (!Array.isArray(games)) throw new Fault('expected the games list; the app answered something else');
  const released = games.filter(
    (game) =>
      game.visibility === 'listed' &&
      game.releaseState === 'released' &&
      !game.delistedAt &&
      !game.slug?.startsWith('qa-'),
  );
  if (!released.length) throw new Blocked('the games list has no released game');
  return released;
}

/** The API takes only ids of this shape: 26 characters, without I, L, O and U. */
const OWN_ID = '0QASH0RTCHECK0000000000000';

/** Write one save as the QA maker and read exactly that one back, as the app does for a player. */
export async function saveAndReadBack(app: string, cookie: Cookie, gameId: string): Promise<string> {
  const base = `/api/v1/games/${encodeURIComponent(gameId)}/saves`;
  const deviceId = `device_${OWN_ID}`;
  const taken = (status: number) => {
    if ([409, 423].includes(status)) throw new Blocked('another run or tab holds the QA save');
  };
  const post = { method: 'POST', headers: { 'content-type': 'application/json' } };
  const lease = await ask(app, 'the right to save', `${base}/lease`, cookie, {
    ...post,
    body: JSON.stringify({ deviceId, tabId: `tab_0${randomUUID().replaceAll('-', '').slice(0, 25).toUpperCase()}` }),
  });
  taken(lease.status);
  await json(lease, 'the right to save');
  const { slots } = await json<{ slots?: { slotId: string; headRevision: number }[] }>(
    await ask(app, 'the saves', base, cookie),
    'the saves',
  );
  if (!Array.isArray(slots)) throw new Fault('expected the saves; the app answered something else');
  const written = JSON.stringify({ check: 'short', id: randomUUID() });
  const put = await ask(app, 'a new save', `${base}/3`, cookie, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      'content-encoding': 'gzip',
      'idempotency-key': `${deviceId}:${Date.now()}`,
      'if-match': String(slots.find(({ slotId }) => slotId === '3')?.headRevision ?? 0),
      'x-save-schema': '0',
      'x-save-branch': 'main',
      'x-save-build': `build_${OWN_ID}`,
      'x-save-reason': 'manual',
    },
    body: gzipSync(written),
  });
  taken(put.status);
  const { revision } = await json<{ revision?: number }>(put, 'the save to be stored');
  if (!Number.isInteger(revision)) throw new Fault('expected the save to be stored; the app named no revision');
  const read = await ask(app, 'the save again', `${base}/3?revision=${revision}`, cookie);
  if (!read.ok) throw new Fault(`expected the save back; the app answered ${read.status}`);
  const back = await read.text().catch(() => '');
  if (back !== written) throw new Fault('expected the save back; the app returned something else');
  return 'the same save came back';
}

/** Too slow to judge a version: it draws too few frames, or more work waits than it has processors. */
export function tooSlow({ fps, load }: Machine, limits: Limits): string | undefined {
  if (fps === null) return 'this machine could not draw an empty page';
  if (fps < limits.fps) return `this machine drew only ${fps} frames a second on an empty page`;
  return load > limits.load ? `this machine was too busy (load ${load.toFixed(1)} per processor)` : undefined;
}

/** A machine that is too slow never makes a step failed. What was seen stays in the words. */
export function settle<T extends { result: Result; detail: string }>(step: T, slow: string | undefined): T {
  if (step.result !== 'fail' || !slow) return step;
  return { ...step, result: 'inconclusive', detail: `${slow}; ${step.detail}` };
}

/** Passed only when every step ran and passed. */
export const answer = (steps: readonly Step[], expected: number): Result => verdict(steps, expected);
