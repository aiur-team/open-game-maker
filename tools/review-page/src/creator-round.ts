import type { Run } from './sources.ts';
import type { TicketSource } from './ticket-sources.ts';

const creatorRoles =
  /^(?:role:(?:ui|design|game-design|visual|gameplay|audio|3d|setting|controls|multiplayer)|lane:creative|hold:kevin-review)$/u;
const creatorMarker = /<!--\s*gm-audience:creator\s*-->/iu;

export function excludesCreatorRound(labels: string[], texts: string[]): boolean {
  if (labels.some((label) => ['lane:ops', 'qa-only', 'role:qa-only', 'non-creator'].includes(label))) return true;
  if (
    labels.includes('role:qa') &&
    !texts.some((text) => creatorMarker.test(text)) &&
    !labels.includes('hold:kevin-review')
  )
    return true;
  return texts.some((text) => /<!--\s*gm-audience:executor\s*-->/iu.test(text));
}

export function isCreatorRound(labels: string[], texts: string[], hasPrototypeReview: boolean, hasEvidence: boolean) {
  return (
    !excludesCreatorRound(labels, texts) &&
    (labels.some((label) => creatorRoles.test(label)) ||
      texts.some((text) => creatorMarker.test(text)) ||
      hasPrototypeReview ||
      hasEvidence)
  );
}

export interface CreatorRound {
  /** Stable entry into the human-review label, unaffected by comments or PR body edits. */
  id: string;
  /** Cards staged during the work preceding this review transition also belong to this round. */
  after: number;
}

type LabelEvent = {
  id: number;
  event: string;
  label?: { name: string };
  created_at: string;
};

export function creatorRound(source: TicketSource, run: Run, ticket: number): CreatorRound | undefined {
  const pages = JSON.parse(
    run(
      source.gh ?? 'gh',
      ['api', `repos/${source.repository}/issues/${ticket}/events?per_page=100`, '--paginate', '--slurp'],
      source.checkout,
    ),
  ) as LabelEvent[][];
  const events = pages
    .flat()
    .filter((event) => event.label?.name === (source.reviewLabel ?? 'agent:human-review'))
    .sort((a, b) => a.id - b.id);
  const labeledIndex = [...events].reverse().findIndex((event) => event.event === 'labeled');
  const entry = labeledIndex < 0 ? -1 : events.length - 1 - labeledIndex;
  const labeled = events[entry];
  if (labeled && events.slice(entry + 1).some((event) => event.event === 'unlabeled')) return undefined;
  if (!labeled || !Number.isSafeInteger(labeled.id))
    throw new Error(`Review label changed or has no event for ${source.repository}#${ticket}`);
  const previousExit = events
    .slice(0, entry)
    .reverse()
    .find((event) => event.event === 'unlabeled');
  const after = previousExit ? Date.parse(previousExit.created_at) : 0;
  if (!Number.isFinite(after)) throw new Error(`Invalid review event for ${source.repository}#${ticket}`);
  return { id: String(labeled.id), after };
}
