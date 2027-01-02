import type { Context } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { resourceOrigin } from '../app/browser-origins.js';
import { HttpError } from '../app/errors.js';
import { reviewMediaUrl } from '../blobs/review-url.js';
import { putCreatorImage } from '../build-chat/media.js';
import { copyOnce, MAX_DETAIL_MEDIA, withinWait } from '../worker-progress/detail.js';
import { withTimeout, workReader, workRef } from '../worker-progress/work-view.js';
import { scopedTicket } from './scope.js';

type Found = Pick<Awaited<ReturnType<typeof scopedTicket>>, 'game' | 'deps' | 'ticket' | 'project'>;

/**
 * The stills a ticket's workers took, newest first (#2955). `scopedTicket` has checked the viewer and that the ticket
 * is this game's. Each picture is copied once into the blob store, re-encoded so no file metadata leaves the host, and
 * mapped to this game, so the blob route checks the viewer's access to the game again on every read.
 */
export async function copiedStills({ game, deps, ticket, project }: Found, origin: string, most = MAX_DETAIL_MEDIA) {
  const runner = workReader(deps);
  // GitHub's ticket numbers only; the runner keys its stills by them.
  if (!project || !runner?.stills || !runner.stillImage || !/^[1-9]\d*$/u.test(ticket))
    return { stills: [], pending: 0 };
  /* Where the ticket is filed: for a game in a repository of its own, that is not always the game's. */
  const [owner, name] = project.split('/') as [string, string];
  const ref = workRef({ owner, name }, ticket);
  const listed = await withTimeout(runner.stills(ref)).catch(() => {
    throw new HttpError(503, 'stills_unavailable');
  });
  const newest = listed.slice(0, most);
  const copies = await Promise.all(
    newest.map(({ id }) =>
      withinWait(
        copyOnce(
          deps,
          `still\n${project.toLowerCase()}\n${ticket}\n${id}`,
          ticket,
          async () => (await putCreatorImage(deps.blobStore, await runner.stillImage!(ref, id))).hash,
        ),
      ),
    ),
  );
  const stills = [];
  for (const [index, { id, at, lane }] of newest.entries()) {
    const hash = copies[index]!;
    if (hash === 'pending' || hash === 'failed') continue;
    // Called for the game mapping it records; the browser builds its own URL from the blob id.
    await reviewMediaUrl(deps, `game:${game.id}`, hash, origin);
    stills.push({ id, at, lane, blobId: hash });
  }
  // Stills exist but none could be read: say so rather than "none yet".
  if (newest.length > 0 && copies.every((copy) => copy === 'failed')) throw new HttpError(503, 'stills_unavailable');
  return { stills, pending: copies.filter((copy) => copy === 'pending').length };
}

export async function readTicketStills(c: Context<ApiBindings>) {
  const found = await scopedTicket(c);
  return copiedStills(found, resourceOrigin(found.deps.config, c.req.raw));
}
