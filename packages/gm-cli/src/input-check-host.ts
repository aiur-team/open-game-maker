import type { InputResult } from '@ogm/gm-verify';

import { CommandError } from './command.js';

/** What the API says about one build's input check (#4531). It plays the build itself; nobody can send it a result. */
export type HostInputCheck = {
  state: 'checking' | 'waiting' | 'passed' | 'failed' | 'not_playable_here';
  /** Why it has not started. */
  reason?: string;
  results?: InputResult[];
  errors?: string[];
  publishResult: string | null;
};
export type InputException = {
  slug: string;
  buildId: string;
  kind: 'before' | 'override';
  since: string;
  by?: string;
  reason?: string;
  faults?: string[];
};
type Host = { api: string; token: string };

const POLL_MS = 10_000;
/** Most checks take a quarter of an hour; a big game on a slow host takes up to three. */
const WAIT_MS = 3.5 * 60 * 60_000;

async function ask<T>({ api, token }: Host, path: string, method = 'GET'): Promise<T> {
  const response = await fetch(`${api}/internal/operator/${path}`, {
    method,
    headers: { 'x-ogm-internal': token },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  /* An answer nobody reads keeps its connection, and with it the process, open until the signal ends it (#4794). */
  if (!response.ok) await response.body?.cancel().catch(() => undefined);
  if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
  if (!response.ok) throw new CommandError(`the API answered HTTP ${response.status} for the input check`);
  return (await response.json()) as T;
}

const buildPath = (game: string, build: string) =>
  `games/${encodeURIComponent(game)}/builds/${encodeURIComponent(build)}/input-check`;

export const inputExceptions = (host: Host) =>
  ask<{ publicKey: string | null; exceptions: InputException[] }>(host, 'input-checks');

export const askInputCheck = (host: Host, game: string, build: string) =>
  ask<HostInputCheck>(host, buildPath(game, build), 'POST');

/** Waits until the build was played and the release that waited for it is made or refused. */
export async function waitForInputCheck(
  host: Host,
  game: string,
  build: string,
  { pollMs = POLL_MS, waitMs = WAIT_MS, say }: { pollMs?: number; waitMs?: number; say?: (line: string) => void } = {},
): Promise<HostInputCheck> {
  let said: string | undefined;
  for (const end = Date.now() + waitMs; ;) {
    /* The API may restart while it plays; the check starts again by itself. */
    const now = await ask<HostInputCheck>(host, buildPath(game, build)).catch((error: unknown) => {
      if (error instanceof CommandError) throw error;
      return undefined;
    });
    if (now?.reason && !said) say?.((said = `waiting: ${now.reason}`));
    const played = now && ['passed', 'failed', 'not_playable_here'].includes(now.state);
    if (now && played) return now;
    if (Date.now() >= end) return now ?? { state: 'waiting', publishResult: null };
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export const inputLines = (results: readonly InputResult[] = []): string[] =>
  results.map(({ id, verdict, reason }) => `${verdict} ${id}: ${reason}`);

/** For `gm publish`: waits for the check of the new build and says what it found. */
export async function playedInputs(
  ctx: { err: (line: string) => void },
  host: Host,
  game: string,
  build: string,
): Promise<HostInputCheck | undefined> {
  ctx.err(
    `playing build ${build} with touch, mouse, keyboard and controller; nobody else can play it before it passed`,
  );
  const check = await waitForInputCheck(host, game, build, { say: ctx.err }).catch((error: Error) => {
    ctx.err(`input check: ${error.message}`);
    return undefined;
  });
  if (!check) return undefined;
  if (check.state !== 'passed') for (const line of inputLines(check.results)) ctx.err(line);
  if (check.state === 'not_playable_here' || check.state === 'waiting')
    ctx.err(`the host could not play it yet; ask again with gm qa inputs --game ${game} --build ${build}`);
  return check;
}
