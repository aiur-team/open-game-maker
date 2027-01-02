import type { AiurClient, TicketDetail } from '@ogm/aiur-client';

import { resourceOrigin } from '../app/browser-origins.js';
import { reviewMediaUrl } from '../blobs/review-url.js';
import { decidedPicture } from '../tasks/task-picture.js';
import { copiedStills } from '../ticket-workflow/stills.js';
import type { scopedTicket } from '../ticket-workflow/scope.js';
import { ticketDetailView, type TicketDetailView } from './detail.js';

type Found = Awaited<ReturnType<typeof scopedTicket>>;

/** The task's picture as its detail's only media, where the creator chose one or a request waits with one. */
export async function decidedMedia(
  { game, deps, ticket }: Pick<Found, 'game' | 'deps' | 'ticket'>,
  origin: string,
): Promise<TicketDetailView['media'] | undefined> {
  const picture = await decidedPicture(deps, game.id, ticket);
  if (!picture) return undefined;
  const { hash, at, from } = picture;
  const url = await reviewMediaUrl(deps, `game:${game.id}`, hash, origin);
  return [{ id: hash, kind: 'image', blobId: hash, url, caption: null, capturedAt: at, from }];
}

/** The picture of a task the work runner serves: the decided one, else the newest its workers took. */
export async function workPicture(found: Found, view: TicketDetailView, request: Request): Promise<TicketDetailView> {
  const origin = resourceOrigin(found.deps.config, request);
  const decided = await decidedMedia(found, origin);
  if (decided) return { ...view, media: decided };
  const taken = await copiedStills(found, origin, 1).catch(() => undefined);
  if (!taken) return { ...view, mediaFailed: true };
  const media = taken.stills.map(({ id, at, lane, blobId }) => ({
    id,
    kind: 'image' as const,
    blobId,
    url: new URL(`/blobs/sha256/${blobId.slice(7)}`, origin).href,
    caption: lane,
    capturedAt: at,
  }));
  return { ...view, media, mediaPending: taken.pending };
}

/** A task's detail from its daemon, for a list with its one picture: a decided one needs no copy of the agent's. */
export async function daemonDetail(
  found: Pick<Found, 'game' | 'deps' | 'ticket'>,
  client: AiurClient,
  read: TicketDetail,
  request: Request,
  isThumbnail: boolean,
): Promise<TicketDetailView> {
  const { game, deps, ticket } = found;
  const origin = resourceOrigin(deps.config, request);
  const decided = isThumbnail ? await decidedMedia(found, origin) : undefined;
  const shown = decided ? { ...read, media: [] } : read;
  const sign = (hash: `sha256:${string}`) => reviewMediaUrl(deps, `game:${game.id}`, hash, origin);
  const view = await ticketDetailView(deps, client, ticket, sign, shown, isThumbnail);
  return decided ? { ...view, media: decided } : view;
}
