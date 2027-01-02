import type { AiurClient, TicketDetail, TicketDetailMedia } from '@ogm/aiur-client';
import type { BlobHash } from '@ogm/blob-store';

import type { AppDeps } from '../app/types.js';
import type { MediaSigner } from '../build-chat/store.js';
import { aiurMediaTiming, capped, MAX_AIUR_MEDIA_BYTES } from '../commands/aiur-media.js';
import type { DecidedPicture } from '../tasks/task-picture.js';
import { belongsToGame, type ticketScope } from './scope.js';
import type { TaskPlan } from './task-plan.js';

type Repository = { owner: string; name: string };
type MediaKind = 'image' | 'video' | 'audio';

// What the hammer panel shows for one ticket (#873), from aiur's ticket detail (aiur-team/aiur#8043): a plain summary,
// where it stands, the worker's media and how it got there. Media is copied once into the blob store and signed like
// a Command's, so the browser never holds an aiur credential and a clip gets the blob route's range reads.
export type TicketDetailView = {
  ticket: string;
  // Aiur's snapshot version. OGM media copies can finish without a new Aiur snapshot.
  version?: string;
  // Which opening of the ticket this is, for comparing only. Another after each reopening; absent when not known.
  generation?: string;
  title: string;
  status: string;
  phase: string | null;
  running: boolean;
  activity: string | null;
  summary: string | null;
  issueUrl: string | null;
  pr: { number: number; url: string; state: string; ci: string | null } | null;
  media: {
    id: string;
    kind: MediaKind;
    blobId: BlobHash;
    url: string;
    caption: string | null;
    capturedAt: string | null;
    /** A list's picture that the creator chose, or an open request shows; absent for the agent's own. */
    from?: DecidedPicture['from'];
  }[];
  // Files still copying: the panel polls until none are left, even for a closed ticket.
  mediaPending: number;
  mediaFailed?: boolean;
  timeline: { at: string; kind: string; label: string | null; quote: string | null }[];
  // Scope and acceptance from OGM's own job plan, sent while aiur is off and has no workflow to show (#3661).
  plan?: TaskPlan;
};

const KIND: Record<string, MediaKind> = { image: 'image', animated_image: 'image', video: 'video', audio: 'audio' };
// A ticket with many rounds can list many files; the gallery shows the newest ones.
export const MAX_DETAIL_MEDIA = 40;

// At most this many daemon-to-blob copies run at once per API process: a ticket may list dozens of large clips, and
// opening it must not start them all together. The rest wait their turn and report as pending.
export const MAX_DETAIL_COPIES = 3;

type Copy = { promise: Promise<BlobHash>; state: 'pending' | 'done' | 'failed' };
type CopyRuntime = { byKey: Map<string, Copy>; active: number; queue: (() => void)[] };
const runtimes = new WeakMap<AppDeps, CopyRuntime>();

async function slot(runtime: CopyRuntime): Promise<() => void> {
  if (runtime.active >= MAX_DETAIL_COPIES) await new Promise<void>((resolve) => runtime.queue.push(resolve));
  runtime.active += 1;
  return () => {
    runtime.active -= 1;
    runtime.queue.shift()?.();
  };
}

/** Copies one file into the blob store once per `key`, sharing the process-wide slots; a failure is retried later. */
export function copyOnce(deps: AppDeps, key: string, ticket: string, put: () => Promise<BlobHash>): Copy {
  let runtime = runtimes.get(deps);
  if (runtime === undefined) runtimes.set(deps, (runtime = { byKey: new Map(), active: 0, queue: [] }));
  const { byKey } = runtime;
  let copy = byKey.get(key);
  if (copy === undefined) {
    const started: Copy = {
      state: 'pending',
      promise: (async () => {
        const release = await slot(runtime);
        try {
          return await put();
        } finally {
          release();
        }
      })(),
    };
    started.promise.then(
      () => {
        started.state = 'done';
      },
      (error: unknown) => {
        started.state = 'failed';
        deps.log({ event: 'ticket_detail_media_copy_failed', ticket, error: (error as Error).name });
        setTimeout(() => byKey.delete(key), aiurMediaTiming.retryAfterMs).unref();
      },
    );
    byKey.set(key, (copy = started));
  }
  return copy;
}

function copied(deps: AppDeps, client: AiurClient, ticket: string, item: TicketDetailMedia): Copy {
  return copyOnce(deps, `${client.baseUrl}\n${ticket}\n${item.id}`, ticket, async () => {
    const file = await client.ticketDetailMedia(ticket, item.url, AbortSignal.timeout(aiurMediaTiming.copyTimeoutMs));
    return (await deps.blobStore.put(capped(file.body, MAX_AIUR_MEDIA_BYTES), item.mime ?? file.mime)).hash;
  });
}

// A copy still running after a short wait leaves this read without the file and counts it as pending, so the panel
// polls again until it lands; a failed copy is left out until its retry window passes.
export async function withinWait(copy: Copy): Promise<BlobHash | 'pending' | 'failed'> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'pending'>((resolve) => {
    timer = setTimeout(() => resolve('pending'), aiurMediaTiming.inboxWaitMs);
  });
  try {
    return await Promise.race([copy.promise, late]);
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function thumbnailItems(media: TicketDetailMedia[]): TicketDetailMedia[] {
  const images = media.filter((item) => KIND[item.kind] === 'image' || KIND[item.kind] === 'video');
  const dated = images.filter((item) => Number.isFinite(Date.parse(text(item.created_at) ?? '')));
  const latest = dated.length
    ? dated.reduce((best, item) =>
        Date.parse(text(item.created_at)!) >= Date.parse(text(best.created_at)!) ? item : best,
      )
    : images.at(-1);
  return latest ? [latest] : [];
}

function githubLink(value: unknown, kind: 'issues' | 'pull'): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'github.com' ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    if (!new RegExp(`^/[^/]+/[^/]+/${kind}/[1-9][0-9]*$`, 'u').test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export async function ticketDetailView(
  deps: AppDeps,
  client: AiurClient,
  ticket: string,
  sign: MediaSigner,
  read: TicketDetail,
  thumbnailOnly = false,
): Promise<TicketDetailView> {
  const items = thumbnailOnly
    ? thumbnailItems(read.media)
    : read.media.filter((item) => KIND[item.kind] !== undefined).slice(-MAX_DETAIL_MEDIA);
  const copies = await Promise.all(items.map((item) => withinWait(copied(deps, client, ticket, item))));
  const media = await Promise.all(
    items.map(async (item, index) => {
      const hash = copies[index]!;
      if (hash === 'pending' || hash === 'failed') return [];
      const url = await sign(hash);
      return [
        {
          id: item.id,
          kind: KIND[item.kind]!,
          blobId: hash,
          url,
          caption: text(item.caption),
          capturedAt: text(item.created_at),
        },
      ];
    }),
  );
  const prUrl = read.pr ? githubLink(read.pr.url, 'pull') : null;
  return {
    ticket,
    version: read.version,
    title: read.title,
    status: read.status,
    phase: text(read.phase),
    running: read.live?.running === true,
    activity: text(read.live?.activity),
    summary: text(read.summary?.text),
    issueUrl: githubLink(read.url, 'issues'),
    pr:
      read.pr && prUrl
        ? { number: read.pr.number, url: prUrl, state: read.pr.state, ci: text(read.pr.ci?.state) }
        : null,
    media: media.flat(),
    mediaPending: copies.filter((copy) => copy === 'pending').length,
    ...(thumbnailOnly ? { mediaFailed: copies.some((copy) => copy === 'failed') } : {}),
    // The browser timeline formats the time of each event. Undated daemon events have no time to display.
    timeline: read.timeline.flatMap(({ at, kind, label, detail }) =>
      at === null ? [] : [{ at, kind, label: text(label), quote: text(detail?.quote) }],
    ),
  };
}

// Whether a ticket is this game's, open or closed. A stale snapshot only vouches for tickets the game's own jobs
// filed: a shared daemon holds other games' tickets, so an unknown ticket is refused.
export async function ownsTicket(
  deps: AppDeps,
  repo: Repository,
  scope: ReturnType<typeof ticketScope>,
  ticket: string,
): Promise<boolean> {
  if (scope.owned.has(ticket)) return true;
  const snapshot = await deps.registry.trackerTickets!(repo, 'open');
  const found = snapshot.tickets.find((item) => item.ticket === ticket);
  if (found && !snapshot.stale) return belongsToGame(found, scope);
  /* One ticket's read, never the closed list: a shared repository's takes longer than the app waits (#3761). */
  const looked = (await deps.registry.trackerTicket?.(repo, ticket, { includeClosed: true })) ?? null;
  return looked !== null && belongsToGame(looked, scope);
}
