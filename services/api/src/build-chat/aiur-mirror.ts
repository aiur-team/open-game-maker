import type { BlobStore } from '@ogm/blob-store';
import type { WorkRunner } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

import type { LogLine } from '../app/types.js';
import type { AiurClientResolver, ChatJob, ChatJobDirectory } from '../app/registry.js';
import { inWorkspace, messageAttachments, mirrorText, readBlob, type AttachmentRow } from './attachments.js';
import { getChatRow, insertChatRow, markMirror, pendingMirrors } from './store.js';

export const MIRROR_FAILED_TEXT = "Your message didn't reach the builder; try again.";

export type MirrorDeps = {
  sqlite: Sqlite;
  jobs: () => ChatJobDirectory | null;
  clientFor: () => AiurClientResolver | null;
  runner?: () => WorkRunner | null;
  blobStore: BlobStore;
  publish: (jobId: string) => void;
  log: (line: LogLine) => void;
  sleep?: (ms: number) => Promise<void>;
  attempts?: number;
  requestTimeoutMs?: number;
};

export interface Mirror {
  // Sends one creator row; resolves once it is sent, failed, or left pending because the job has no ticket yet.
  mirror(id: string): Promise<void>;
  // Sends every pending creator row of the job, oldest first. Called when a job changes (its ticket may now exist).
  flushPending(jobId: string): Promise<void>;
}

type Image = { name: string; mime_type: string; data: string };
type Channel = {
  ticket: string;
  images: boolean;
  send(message: string, key: string, signal: AbortSignal, images?: Image[]): Promise<void>;
};

const backoff = (attempt: number) => Math.min(1000 * 2 ** attempt, 60_000);
const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref();
  });

// Creator rows are stored before this runs; a worker being down never blocks a post. The row id is the message key, so
// a resend is answered from the first one's receipt (aiur's `message_id`, the runner's keyed write).
export function createMirror(deps: MirrorDeps): Mirror {
  const sleep = deps.sleep ?? defaultSleep;
  const attempts = deps.attempts ?? 5;
  const requestTimeoutMs = deps.requestTimeoutMs ?? 15_000;
  const drains = new Map<string, Promise<void>>();

  function fail(row: NonNullable<ReturnType<typeof getChatRow>>, ticket: string): boolean {
    markMirror(deps.sqlite, row.id, 'failed');
    insertChatRow(deps.sqlite, {
      jobId: row.jobId,
      actor: 'system',
      kind: 'text',
      text: MIRROR_FAILED_TEXT,
      aiur: { ticket },
    });
    deps.publish(row.jobId);
    return true;
  }

  // Where a creator row goes: the work runner's ticket for app-filed work (#3432), otherwise the job's aiur daemon.
  async function channel(job: ChatJob): Promise<Channel | null> {
    const runner = job.work ? deps.runner?.() : null;
    if (runner && job.work) {
      const ref = job.work;
      // The runner keeps the text in OGM and posts only a pointer; image bytes stay in OGM, named in the text.
      return {
        ticket: String(ref.issue),
        images: false,
        send: async (message, key) => void (await runner.message(ref, message, key)),
      };
    }
    if (!job.aiur) return null;
    const resolveClient = deps.clientFor();
    const client = resolveClient ? await resolveClient(job.aiur.daemonSlug) : null;
    if (!client) return null;
    const ticket = job.aiur.ticket;
    return {
      ticket,
      images: true,
      send: async (message, key, signal, images) => {
        if (images?.length) await client.message(ticket, message, key, signal, images);
        else await client.message(ticket, message, key, signal);
      },
    };
  }

  async function send(id: string): Promise<boolean> {
    const row = getChatRow(deps.sqlite, id);
    if (row === null || row.mirrorState !== 'pending') return true;
    const job = await deps.jobs()?.get(row.jobId);
    const target = job ? await channel(job) : null;
    if (!target) return false;
    let attachments = messageAttachments(deps.sqlite, row.id);
    if (!attachments.length && row.kind === 'image' && row.mediaHash) {
      attachments = [
        {
          id: row.id,
          kind: 'image',
          name: 'image.webp',
          mime: 'image/webp',
          bytes: 1,
          jobId: row.jobId,
          creatorId: '',
          messageId: row.id,
          blobHash: row.mediaHash,
          createdAt: row.at,
        } satisfies AttachmentRow,
      ];
    }
    const placed = attachments.length > 0 && (await inWorkspace(deps.sqlite, row.jobId, attachments));
    const images = [];
    for (const item of attachments) {
      if (item.kind !== 'image' || !target.images) continue;
      const bytes = await readBlob(deps.blobStore, item.blobHash);
      if (!bytes) return fail(row, target.ticket);
      images.push({ name: item.name, mime_type: item.mime, data: bytes.toString('base64') });
    }
    const message = attachments.length > 0 ? await mirrorText(row.text, attachments, deps, placed) : row.text;
    if (message === null) return false;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        await target.send(message, row.id, AbortSignal.timeout(requestTimeoutMs), images);
        markMirror(deps.sqlite, id, 'sent');
        return true;
      } catch (error) {
        deps.log({
          event: 'chat-mirror-error',
          jobId: row.jobId,
          messageId: id,
          attempt,
          error: (error as Error).name,
        });
        if (attempt < attempts - 1) await sleep(backoff(attempt));
      }
    }
    return fail(row, target.ticket);
  }

  function mirror(id: string): Promise<void> {
    const row = getChatRow(deps.sqlite, id);
    return row === null ? Promise.resolve() : flushPending(row.jobId);
  }

  function flushPending(jobId: string): Promise<void> {
    const previous = drains.get(jobId) ?? Promise.resolve();
    const task = previous
      .catch(() => {})
      .then(async () => {
        for (const row of pendingMirrors(deps.sqlite, jobId)) if (!(await send(row.id))) break;
      });
    const tracked = task.finally(() => {
      if (drains.get(jobId) === tracked) drains.delete(jobId);
    });
    drains.set(jobId, tracked);
    return tracked;
  }

  return {
    mirror,
    flushPending,
  };
}
