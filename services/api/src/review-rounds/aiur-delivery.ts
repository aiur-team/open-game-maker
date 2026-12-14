import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { AiurHttpError, type AiurClient, type TicketDetail } from '@ogm/aiur-client';
import type { ReworkDelivery } from './rework.js';
import type { ReviewRound } from './store.js';

const HANDOFF_TEXT_LIMIT = 18_000;

function truncateUtf8(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value);
  if (bytes.length <= maxBytes) return value;
  return new TextDecoder().decode(bytes.subarray(0, maxBytes));
}

function githubLink(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'github.com' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function doneLink(detail: TicketDetail): string | null {
  return githubLink(detail.pr?.url ?? detail.url);
}

function requestKey(gameId: string, ticket: string, roundId: string, marker: string): string {
  const digest = createHash('sha256').update(`${gameId}:${ticket}:${roundId}:${marker}`).digest('hex');
  return `review-round:${digest}`;
}

function mediaReferences(media: string): string {
  try {
    const parsed: unknown = JSON.parse(media);
    if (!Array.isArray(parsed)) return media;
    const references = JSON.stringify(
      parsed.map((item: unknown) => {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) return item;
        const entry = item as Record<string, unknown>;
        return {
          kind: entry.kind,
          ref: entry.ref,
          ...(entry.role === undefined ? {} : { role: entry.role }),
          ...(entry.scenario === undefined ? {} : { scenario: entry.scenario }),
        };
      }),
    );
    if (Buffer.byteLength(references) <= 4_000) return references;
    const packed = deflateRawSync(Buffer.from(references)).toString('base64');
    return `Deflate-raw/base64 JSON; decode with Node zlib before use:\n${packed}`;
  } catch {
    return media;
  }
}

async function ticketDetail(
  client: Partial<Pick<AiurClient, 'ticketDetail'>>,
  ticket: string,
): Promise<TicketDetail | undefined> {
  if (!client.ticketDetail) return undefined;
  try {
    return await client.ticketDetail(ticket, AbortSignal.timeout(15_000));
  } catch (error) {
    if (error instanceof AiurHttpError && error.status === 404) return undefined;
    throw error;
  }
}

function handoffText(
  original: string,
  round: ReviewRound,
  reason: string,
  detail: TicketDetail,
  shippedLink: string | null,
): string {
  const shipped = [
    detail.summary?.text ? `Last workpad summary: ${truncateUtf8(detail.summary.text, 2_500)}` : null,
    shippedLink
      ? detail.pr?.merged_at
        ? `Merged PR: ${shippedLink}`
        : detail.pr?.url
          ? `Latest PR: ${shippedLink}`
          : null
      : null,
    detail.timeline
      .filter((entry) => ['commit', 'change', 'merged'].includes(entry.kind))
      .map((entry) => `${entry.kind}: ${truncateUtf8(entry.label ?? JSON.stringify(entry.detail ?? {}), 240)}`.trim())
      .join('\n'),
  ]
    .filter(Boolean)
    .join('\n');
  const reasonWithoutNotes = round.notes ? reason.replace(round.notes, '').trim() : reason;
  const lines = [
    `Review handoff for original ticket #${original}, round ${round.id}.`,
    `Original ticket: ${githubLink(detail.url) ?? `#${original}`} (${detail.title}).`,
    `Round: ${round.round}; track ${round.track}; phase ${round.phase}; reviewed commit ${round.sha}.`,
    `Media Kevin reviewed:\n${mediaReferences(round.media)}`,
    `Kevin's pick: ${round.verdict ?? 'unknown'}\nKevin's notes (verbatim):\n${round.notes ?? ''}`,
    'First step: decide whether this verdict requests new work or is already covered by the shipped change. If already done, reply to the player in plain words with what covers it and a link, then stop without a PR. Otherwise continue as a normal follow-up ticket.',
  ];
  let core = lines.join('\n\n');
  let coreBytes = Buffer.byteLength(core);
  if (coreBytes > HANDOFF_TEXT_LIMIT) {
    lines[3] = `Media Kevin reviewed: OGM game ${round.gameId}, review round ${round.id} (original ticket #${original}).`;
    core = lines.join('\n\n');
    coreBytes = Buffer.byteLength(core);
  }
  if (coreBytes > HANDOFF_TEXT_LIMIT) throw new Error('review_handoff_too_large');
  const optionalBytes = HANDOFF_TEXT_LIMIT - coreBytes;
  const shippedText = `What the prior agent shipped:\n${shipped || 'No shipped work summary was available.'}`;
  const shippedBudget = Math.min(3_500, Math.floor(optionalBytes * 0.6));
  const reasonBudget = Math.min(2_000, optionalBytes - shippedBudget);
  const context = [
    truncateUtf8(shippedText, shippedBudget),
    reasonWithoutNotes ? truncateUtf8(`Review action context:\n${reasonWithoutNotes}`, reasonBudget) : '',
  ].filter(Boolean);
  return [...lines.slice(0, 3), ...context, ...lines.slice(3)].join('\n\n');
}

// The transcript includes queued operator input as well as delivered turns. A queued marker proves that a second
// rework should not be sent, but does not by itself prove that a worker consumed it.
export function aiurReworkDelivery(
  client: Pick<AiurClient, 'ticketTranscript' | 'rework' | 'issue'> &
    Partial<Pick<AiurClient, 'ticketDetail' | 'startAgentConversation'>>,
  roundId: string,
  verdictAt: string,
): ReworkDelivery {
  return {
    async findMarker(ticket, marker) {
      let cursor: string | undefined;
      for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
        const page = await client.ticketTranscript(ticket, cursor);
        const marked = page.events.find((event) => event.body.includes(marker));
        if (marked) {
          if (marked.turn_id) return { runId: marked.turn_id };
          const detail = await ticketDetail(client, ticket);
          if (detail?.state === 'closed') return { runId: null, pending: false, terminal: true };
          const issue = await client.issue(ticket);
          const run = issue.running;
          const started = run?.started_at;
          const session = run?.session_id;
          const runId =
            issue.status === 'running' &&
            issue.queue.depth === 0 &&
            typeof session === 'string' &&
            typeof started === 'string' &&
            Date.parse(started) >= Date.parse(verdictAt)
              ? session
              : null;
          const queued = typeof issue.queue.depth === 'number' && issue.queue.depth > 0;
          return runId ? { runId } : { runId: null, pending: issue.status === 'running' || queued };
        }
        if (page.nextCursor === null) {
          const detail = await ticketDetail(client, ticket);
          return detail?.state === 'closed' ? { runId: null, pending: false, terminal: true } : null;
        }
        if (page.nextCursor === cursor) throw new Error('aiur_transcript_cursor_repeated');
        cursor = page.nextCursor;
      }
      // An incomplete search cannot prove that a previous dispatch did not happen.
      throw new Error('aiur_transcript_search_incomplete');
    },
    async rework(ticket, reason, round) {
      const marker = /<!-- gm-review-[^ ]+ -->/u.exec(reason)?.[0] ?? `<!-- gm-review-verdict:${roundId} -->`;
      const receipt = await this.findMarker(ticket, marker);
      const detail = await ticketDetail(client, ticket);
      if (detail?.state !== 'closed') {
        if (!receipt) await client.rework(ticket, reason, requestKey(round.gameId, ticket, roundId, marker));
        return;
      }
      if (receipt?.runId) return;
      if (!detail || !client.startAgentConversation) throw new Error('review_handoff_unavailable');
      const link = doneLink(detail);
      const conversation = await client.startAgentConversation(
        {
          text: handoffText(ticket, round, reason, detail, link),
          owner: 'review-follow-up',
          client_request_id: requestKey(round.gameId, ticket, roundId, marker),
          title: `Review follow-up: ${detail.title}`,
        },
        AbortSignal.timeout(15_000),
      );
      return `review-follow-up:${conversation.conversation_id}`;
    },
  };
}
