import { requiresRealPathProof } from '@ogm/contracts';
import type { GmContext } from './command.js';
import { workRead } from './work-io.js';

type LinkedIssue = { number: number; body?: string | null };

const IssueRef = /(?:[\w.-]+\/[\w.-]+)?#\d+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+/giu;
const reference = `(?:${IssueRef.source})`;
const ClosingRefs = new RegExp(
  `\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s*:?\\s+${reference}(?:\\s*(?:,|and)\\s*${reference})*`,
  'giu',
);

const closingRefs = (body: string) =>
  [...body.matchAll(ClosingRefs)].flatMap((match) => match[0].match(IssueRef) ?? []);

export const hasLocalClosingRefs = (body: string): boolean => closingRefs(body).some((ref) => ref.startsWith('#'));

export const relatedLocalTickets = (body: string) =>
  [...body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\s*:?\s+#\d+(?:\s*(?:,|and)\s*#\d+)*/gi)].flatMap(
    (match) => [...match[0].matchAll(/#(\d+)\b/g)].map((id) => Number(id[1])),
  );

export async function linkedProofProblems(ctx: GmContext, body: string, includeLocal: boolean): Promise<string[]> {
  const tickets = closingRefs(body).filter((ref) => includeLocal || !ref.startsWith('#'));
  const paths = new Set(
    tickets.map((ref) => {
      if (ref.startsWith('#')) return `{owner}/{repo}/issues/${ref.slice(1)}`;
      return ref.replace(/^https:\/\/github\.com\//iu, '').replace('#', '/issues/');
    }),
  );
  const checks = await Promise.all(
    [...paths].map(async (path) => {
      const issue = JSON.parse(await workRead(ctx, 'gh', ['api', `repos/${path}`])) as LinkedIssue;
      const ref = path.replace('{owner}/{repo}', '').replace('/issues/', '#');
      return requiresRealPathProof(issue.body ?? '') ? [ticketProofProblem(ref)] : [];
    }),
  );
  return checks.flat();
}

export function reviewProofProblems(body: string, linkedIssues: readonly LinkedIssue[] = []): string[] {
  const closing = closingRefs(body);
  if (closing.length === 0) return [];
  if (requiresRealPathProof(body))
    return ['Real-path proof required: use Refs and close the ticket separately with the verified recording.'];
  const local = new Set(closing.filter((ref) => ref.startsWith('#')));
  return linkedIssues
    .filter((issue) => local.has(`#${issue.number}`) && requiresRealPathProof(issue.body ?? ''))
    .map((issue) => ticketProofProblem(`#${issue.number}`));
}

function ticketProofProblem(ref: string): string {
  return `${ref} requires real-path proof: use Refs and close with the verified recording.`;
}
