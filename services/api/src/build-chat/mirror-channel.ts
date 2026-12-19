import type { WorkRunner } from '@ogm/contracts';

import type { AiurClientResolver, ChatJob } from '../app/registry.js';

type Image = { name: string; mime_type: string; data: string };

export type MirrorChannel = {
  ticket: string;
  // Whether image bytes travel with the message; otherwise they stay in OGM, named in the text.
  images: boolean;
  send(message: string, key: string, signal: AbortSignal, images?: Image[]): Promise<void>;
};

const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });

/**
 * Where a creator's chat row goes: the work runner's ticket for app-filed work (#3432), which keeps the text in OGM
 * and posts only a pointer, otherwise the job's aiur daemon. Null while the job has neither yet.
 */
export async function mirrorChannel(
  deps: { clientFor: () => AiurClientResolver | null; runner?: () => WorkRunner | null },
  job: ChatJob,
): Promise<MirrorChannel | null> {
  const runner = job.work ? deps.runner?.() : null;
  if (runner && job.work) {
    const ref = job.work;
    return {
      ticket: String(ref.issue),
      images: false,
      // The runner takes no signal, so the attempt's timeout is raced here: a hung GitHub call fails the attempt and the
      // mirror retries it under the same key instead of holding the job's queue.
      send: async (message, key, signal) =>
        void (await Promise.race([runner.message(ref, message, key), aborted(signal)])),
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
