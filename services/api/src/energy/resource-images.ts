import { schema } from '@ogm/db';
import { and, desc, inArray } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { decidedPictures, isPicture, roundStill } from '../tasks/task-picture.js';

type ImageWork = { id: string; gameId: string; issue: number | null; active: boolean; previous: boolean };
const ticketKey = (gameId: string, ticket: string | number) => `${gameId}:${ticket}`;

// Existing review blob policy serves these URLs. Query only jobs the viewer may see and reuse the latest result still.
export async function resourceTaskImages(
  { db, blobStore }: Pick<AppDeps, 'db' | 'blobStore'>,
  appOrigin: string,
  work: ImageWork[],
): Promise<Map<string, string>> {
  const images = new Map<string, string>();
  const jobs = new Map(work.filter(({ active, previous }) => active || previous).map((row) => [row.id, row]));
  if (jobs.size === 0) return images;
  const jobByTicket = new Map<string, string>();
  const tickets = new Set<string>();
  function link(job: ImageWork, issue: number) {
    const ticket = String(issue);
    jobByTicket.set(ticketKey(job.gameId, ticket), job.id);
    tickets.add(ticket);
  }
  for (const job of jobs.values()) if (job.issue !== null) link(job, job.issue);
  const children = db
    .select({ jobId: schema.jobTickets.jobId, issue: schema.jobTickets.issueNumber })
    .from(schema.jobTickets)
    .where(inArray(schema.jobTickets.jobId, [...jobs.keys()]))
    .all();
  for (const child of children) {
    const job = jobs.get(child.jobId);
    if (job) link(job, child.issue);
  }
  if (tickets.size === 0) return images;
  const show = (id: string, hash: string) => images.set(id, new URL(`/blobs/sha256/${hash.slice(7)}`, appOrigin).href);

  /* A job stands for all its tickets: the latest choice or open request among them comes before any other still. */
  const decided = [...jobByTicket].flatMap(([key, id]) => {
    const { gameId } = jobs.get(id)!;
    return decidedPictures(db, gameId, key.slice(gameId.length + 1)).map((picture) => ({ id, ...picture }));
  });
  for (const { id, hash } of decided.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)))
    if (!images.has(id) && (await isPicture(blobStore, hash))) show(id, hash);

  const rounds = db
    .select({
      gameId: schema.reviewRounds.gameId,
      ticket: schema.reviewRounds.ticket,
      media: schema.reviewRounds.media,
      category: schema.reviewRounds.category,
    })
    .from(schema.reviewRounds)
    .where(
      and(
        inArray(schema.reviewRounds.gameId, [...new Set([...jobs.values()].map(({ gameId }) => gameId))]),
        inArray(schema.reviewRounds.ticket, [...tickets]),
      ),
    )
    .orderBy(desc(schema.reviewRounds.postedAt), desc(schema.reviewRounds.id))
    .all();
  for (const round of rounds) {
    const id = jobByTicket.get(ticketKey(round.gameId, round.ticket));
    if (id === undefined || images.has(id)) continue;
    const still = roundStill(round);
    if (still) show(id, still);
  }
  return images;
}
