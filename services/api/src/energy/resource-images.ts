import { schema, type Db } from '@ogm/db';
import { and, desc, inArray } from 'drizzle-orm';

type ImageWork = { id: string; gameId: string; issue: number | null; active: boolean; previous: boolean };
type ReviewItem = { kind?: unknown; ref?: unknown; role?: unknown } | null;
const ticketKey = (gameId: string, ticket: string | number) => `${gameId}:${ticket}`;

// Existing review blob policy serves these URLs. Query only jobs the viewer may see and reuse the latest result still.
export function resourceTaskImages(db: Db, appOrigin: string, work: ImageWork[]): Map<string, string> {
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
    const items = JSON.parse(round.media) as ReviewItem[];
    if (round.category === 'gameplay' && !items.some((item) => item?.kind === 'build')) continue;
    const still = items.find(
      (item) =>
        item?.kind === 'still' &&
        item.role !== 'target' &&
        typeof item.ref === 'string' &&
        /^sha256:[0-9a-f]{64}$/u.test(item.ref),
    );
    if (typeof still?.ref === 'string') images.set(id, new URL(`/blobs/sha256/${still.ref.slice(7)}`, appOrigin).href);
  }
  return images;
}
