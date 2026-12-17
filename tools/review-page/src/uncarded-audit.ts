import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Card } from './cards.ts';
import type { FeedCard } from './feeds.ts';

type Ticket = Pick<Card, 'repo' | 'ticket'> & Partial<FeedCard>;
const key = (card: Ticket) => `${card.repo}#${card.ticket}`;
export const reviewFingerprint = (ticket: Ticket) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        ticket.prNumber,
        ticket.title,
        ticket.take,
        ticket.play,
        ticket.link,
        ticket.appPreview,
        ticket.requiresPlay,
        ticket.shared,
      ]),
    )
    .digest('hex');

/** Count only rounds missing from the last confirmed publication, and alert once until they are carded. */
export function updateUncarded(
  state: string,
  attention: string | undefined,
  tickets: Ticket[],
  cards: Ticket[],
  recording = false,
): void {
  const file = join(state, 'uncarded-reviews.json');
  const previous = existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as {
        alerted?: string[];
        count?: number;
        checkedAt?: string;
        zeroSince?: string;
        confirmed?: Record<string, string>;
      })
    : {};
  const now = Date.now();
  const expected = new Map(
    tickets.filter((ticket) => ticket.ticket).map((ticket) => [key(ticket), reviewFingerprint(ticket)]),
  );
  const confirmed = Object.fromEntries(
    Object.entries(previous.confirmed ?? {}).filter(([ticket]) => expected.has(ticket)),
  );
  const represented = (ticket: string, round: string) =>
    cards.some((card) => key(card) === ticket && card.reviewAudit === round);
  if (recording) for (const [ticket, round] of expected) if (represented(ticket, round)) confirmed[ticket] = round;
  const missing = [...expected.keys()]
    .filter((ticket) => !represented(ticket, expected.get(ticket)!) || confirmed[ticket] !== expected.get(ticket))
    .sort();
  const alerted = new Set((previous.alerted ?? []).filter((ticket) => missing.includes(ticket)));
  if (attention) {
    for (const ticket of missing) {
      if (alerted.has(ticket)) continue;
      appendFileSync(
        attention,
        `${new Date(now).toISOString()} HS_ATTENTION review-build: UNCARDED-REVIEW ${ticket}\n`,
        {
          mode: 0o600,
        },
      );
      alerted.add(ticket);
    }
  }
  const elapsed = now - Date.parse(previous.checkedAt ?? '');
  const uninterrupted = previous.count === 0 && elapsed >= 0 && elapsed <= 600_000;
  const zeroSince = missing.length
    ? undefined
    : uninterrupted && previous.zeroSince
      ? previous.zeroSince
      : new Date(now).toISOString();
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(
    temporary,
    JSON.stringify({
      count: missing.length,
      tickets: missing,
      alerted: [...alerted],
      checkedAt: new Date(now).toISOString(),
      zeroSince,
      confirmed,
    }),
    {
      mode: 0o600,
    },
  );
  renameSync(temporary, file);
}
