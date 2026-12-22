import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** These IDs identify one exact relay card version in the app (#3441). */
export interface ReviewRound {
  repo: string;
  ticket: number;
  cardIds: string[];
  expectations?: Record<string, CardEvidence>;
}

interface CardEvidence {
  play?: string;
  mediaCount: number;
}

export interface OgmReviewPublication {
  origin: string;
  sessionFile: string;
  database: string;
}

type Audit = {
  status: 'ok' | 'unavailable';
  checkedAt: string;
  alerted: string[];
  count?: number;
  tickets?: string[];
  zeroSince?: string;
};

const key = (repo: string, ticket: number | string) => `${repo.toLowerCase()}#${ticket}`;
const cardKey = (repo: string, ticket: number | string, id: string) => `${key(repo, ticket)}/${id}`;
const commandId = /^dec_[a-f0-9]{16}$/u;
const validRepo = /^[\w.-]+\/[\w.-]+$/u;

function ownerCookies(file: string, url: URL): string {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let state: { cookies?: unknown[] };
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.size > 1_000_000)
      throw new Error('owner session must be a private storage-state file');
    state = JSON.parse(readFileSync(fd, 'utf8')) as typeof state;
  } finally {
    closeSync(fd);
  }
  const pairs = (state.cookies ?? []).flatMap((item) => {
    const cookie = item as {
      domain: string;
      path: string;
      name: string;
      value: string;
      expires: number;
      secure: boolean;
    };
    if (typeof cookie?.domain !== 'string' || typeof cookie.path !== 'string') return [];
    const domain = cookie.domain.toLowerCase();
    if (
      domain !== url.hostname &&
      !(domain.startsWith('.') && (url.hostname === domain.slice(1) || url.hostname.endsWith(domain)))
    )
      return [];
    const path = cookie.path;
    if (path !== url.pathname && !url.pathname.startsWith(path.endsWith('/') ? path : `${path}/`)) return [];
    if (
      (cookie.secure && url.protocol !== 'https:') ||
      (cookie.expires !== -1 && !(cookie.expires > Date.now() / 1000))
    )
      return [];
    if (
      typeof cookie.name !== 'string' ||
      !/^[!#$%&'*+\-.^_`|~\w]+$/u.test(cookie.name) ||
      typeof cookie.value !== 'string' ||
      /[\s;,"\\]/u.test(cookie.value)
    )
      return [];
    return [`${cookie.name}=${cookie.value}`];
  });
  if (!pairs.length) throw new Error('no authorized owner session cookie');
  return pairs.join('; ');
}

/** Read what the owner can see, using the same GET as Reviews. An incomplete read is not evidence of absence. */
async function visibleCards(config: OgmReviewPublication): Promise<Map<string, CardEvidence>> {
  const origin = new URL(config.origin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (
    (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopback)) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new Error('invalid app origin');
  const url = new URL('/api/v1/me/core-commands', origin);
  const reply = await fetch(url, {
    headers: { cookie: ownerCookies(config.sessionFile, url) },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!reply.ok) throw new Error('review feed unavailable');
  const body = (await reply.json()) as { source?: string; targetsUnavailable?: boolean; commands?: unknown[] };
  if (body.source !== 'off' || body.targetsUnavailable !== false || !Array.isArray(body.commands))
    throw new Error('review feed incomplete');
  const cards = new Map<string, CardEvidence>();
  for (const item of body.commands) {
    const row = item as {
      command_id?: string;
      repo?: string;
      ticket?: string;
      source?: string;
      daemon?: string;
      play_url?: unknown;
      options?: { media?: { url?: unknown } }[];
    };
    if (
      typeof row?.repo !== 'string' ||
      !validRepo.test(row.repo) ||
      typeof row.ticket !== 'string' ||
      !/^[1-9]\d*$/u.test(row.ticket) ||
      typeof row.command_id !== 'string' ||
      !commandId.test(row.command_id) ||
      row.source !== 'core' ||
      row.daemon !== 'core'
    )
      throw new Error('unexpected review feed response');
    cards.set(cardKey(row.repo, row.ticket, row.command_id), {
      ...(typeof row.play_url === 'string' ? { play: row.play_url } : {}),
      mediaCount: Array.isArray(row.options)
        ? row.options.filter((option) => typeof option?.media?.url === 'string' && option.media.url.length > 0).length
        : 0,
    });
  }
  return cards;
}

/** The app can list a card before its media copy completes. Only generated cards carry explicit evidence expectations. */
function cardVisible(round: ReviewRound, id: string, cards: Map<string, CardEvidence>): boolean {
  const actual = cards.get(cardKey(round.repo, round.ticket, id));
  const expected = round.expectations?.[id];
  return (
    !!actual &&
    (!expected || ((!expected.play || expected.play === actual.play) && actual.mediaCount >= expected.mediaCount))
  );
}

/** The API hides cards whose answers reached the work runner. Its keyed delivery receipt prevents a false alarm in
 * the interval before the worker updates the ticket label. Do not use an answer to a different card or ticket. */
function missingRounds(rounds: ReviewRound[], cards: Map<string, CardEvidence>, database: string): string[] {
  const db = new DatabaseSync(database, { readOnly: true, timeout: 5_000 });
  try {
    const answered = db.prepare(
      "SELECT 1 FROM work_events WHERE repo = ? AND issue = ? AND kind = 'message.posted' AND json_extract(detail, '$.key') = ? LIMIT 1",
    );
    return [
      ...new Set(
        rounds
          .filter(
            (round) =>
              !round.cardIds.length ||
              round.cardIds.some(
                (id) =>
                  !cardVisible(round, id, cards) &&
                  !answered.get(round.repo.toLowerCase(), round.ticket, `review-${id}`),
              ),
          )
          .map((round) => key(round.repo, round.ticket)),
      ),
    ].sort();
  } finally {
    db.close();
  }
}

function successfulAudit(
  missing: string[],
  previous: Partial<Audit>,
  attention: string | undefined,
  now: number,
): Audit {
  const alerted = new Set((previous.alerted ?? []).filter((ticket) => missing.includes(ticket)));
  const checkedAt = new Date(now).toISOString();
  if (attention)
    for (const ticket of missing) {
      if (alerted.has(ticket)) continue;
      appendFileSync(attention, `${checkedAt} HS_ATTENTION review-build: UNCARDED-REVIEW ${ticket}\n`, { mode: 0o600 });
      alerted.add(ticket);
    }
  const elapsed = now - Date.parse(previous.checkedAt ?? '');
  const uninterrupted = previous.status === 'ok' && previous.count === 0 && elapsed >= 0 && elapsed <= 600_000;
  return {
    status: 'ok',
    checkedAt,
    alerted: [...alerted],
    count: missing.length,
    tickets: missing,
    ...(missing.length ? {} : { zeroSince: uninterrupted && previous.zeroSince ? previous.zeroSince : checkedAt }),
  };
}

/** The app-visible audit has its own receipt, so the outgoing Artifact updater cannot overwrite its evidence. */
export async function auditOgmReviews(
  state: string,
  attention: string | undefined,
  rounds: ReviewRound[] | undefined,
  publication?: OgmReviewPublication,
): Promise<Audit> {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const file = join(state, 'ogm-uncarded-reviews.json');
  const previous = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Partial<Audit>) : {};
  let missing: string[] | undefined;
  try {
    if (publication && rounds) missing = missingRounds(rounds, await visibleCards(publication), publication.database);
  } catch {
    // Never log response bodies, owner cookies, or database details from a failed authenticated read.
  }
  const now = Date.now();
  const result: Audit = missing
    ? successfulAudit(missing, previous, attention, now)
    : { status: 'unavailable', checkedAt: new Date(now).toISOString(), alerted: previous.alerted ?? [] };
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(result), { mode: 0o600 });
  renameSync(temporary, file);
  return result;
}
