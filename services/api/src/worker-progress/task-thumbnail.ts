import { reviewMediaUrl } from '../blobs/review-url.js';
import { decidedPicture } from '../tasks/task-picture.js';
import { copiedStills } from '../ticket-workflow/stills.js';
import type { scopedTicket } from '../ticket-workflow/scope.js';
import type { TicketDetailView } from './detail.js';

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
export async function workPicture(found: Found, view: TicketDetailView, origin: string): Promise<TicketDetailView> {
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
