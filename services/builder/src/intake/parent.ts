import { createHash } from 'node:crypto';

import { ScopeChoices } from '@ogm/contracts';
import { audioDirectionText, hasAudioDirection } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import { fontChoiceLines } from '../scope/font-choices.js';
import { assetPreferenceLines } from '../scope/asset-preferences.js';

// A New Game request's parent issue: the one issue the New Game flow files when the creator finishes the scope chat.
// It carries only a privacy-safe summary and an opaque reference; the conversation, transcripts, pastes, attachments
// and design spec stay in the app's private storage behind the internal API. The parent never carries a dispatch
// label, so no worker claims it: a separate planner ticket creates the Build Order with gm-new-game.
export const PARENT_LABEL = 'request:new-game';
export const PARENT_TICKET_KEY = 'new-game';

// The creation choices are short labels; the brief is one paraphrased paragraph. Anything longer is cut, and an
// address-shaped value is redacted, because nothing raw reaches GitHub.
const CHOICE_MAX = 120;
const BRIEF_MAX = 400;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

type JobRow = typeof schema.jobs.$inferSelect;
type GameRow = typeof schema.games.$inferSelect;

export type ParentIssue = {
  title: string;
  body: string;
  sig: string;
  labels: string[];
  // The opaque reference an authorised agent resolves through the internal API; it grants nothing without a token.
  reference: string;
  choices: ScopeChoices | null;
  brief: string;
};

/**
 * The parent issue for a job, or null when the job is not a New Game request. Only the New Game flow's `new_game`
 * job reaches the parent path: an editor's chat request is a `feature` job and keeps filing one ordinary ticket.
 */
export function parentIssueFor(
  db: Db,
  job: Pick<JobRow, 'id' | 'gameId' | 'kind' | 'createdAt' | 'plan'>,
  game: Pick<GameRow, 'id' | 'title' | 'slug'>,
): ParentIssue | null {
  if (job.kind !== 'new_game') return null;
  const plan = json(job.plan);
  const choices = latestAgreedChoices(db, job);
  const publicText = publicChoiceFormatter(choices);
  const title = publicText(plan.title, CHOICE_MAX);
  if (title === '') return null;
  const brief = publicText(plan.summary, BRIEF_MAX);
  const reference = job.id;
  const unsigned = [
    choicesSection(choices, (value) => publicText(value, CHOICE_MAX)),
    `Brief: ${brief === '' ? 'none recorded' : brief}`,
    [
      '## Request',
      `- Game: ${game.id}`,
      `- Slug: ${game.slug ?? 'unknown'}`,
      `- Private context reference: ${reference}`,
    ].join('\n'),
    'The scope conversation, voice transcripts, pastes, attachments and the agreed design spec are not in this issue. An authorised agent reads them from the internal API with a scoped token.',
  ]
    .filter((section) => section !== '')
    .join('\n\n');
  const sig = createHash('sha256').update(unsigned).digest('hex');
  return {
    title,
    body: `${unsigned}\n\n<!-- gm-job:${job.id} gm-ticket:${PARENT_TICKET_KEY} gm-sig:${sig} -->`,
    sig,
    labels: [PARENT_LABEL, `feature:gm-${job.id}`],
    reference,
    choices,
    brief,
  };
}

function choicesSection(choices: ScopeChoices | null, plain: (value: string) => string): string {
  if (choices === null) return '';
  const lines = [
    `- Genre: ${plain(choices.genre)}`,
    `- Vibe: ${plain(choices.vibe)}`,
    `- Family: ${plain(choices.family)}`,
    `- World: ${plain(choices.world)}`,
    `- Players: ${choices.players}`,
    `- Point of view: ${plain(choices.pov)}`,
    ...(hasAudioDirection(choices.audio) ? [`- Audio direction: ${plain(audioDirectionText(choices.audio))}`] : []),
    ...fontChoiceLines(choices.fonts, plain),
    ...assetPreferenceLines(choices.assetPreferences),
    ...(choices.other === undefined ? [] : [`- Other: ${plain(choices.other)}`]),
  ];
  return ['## Creation choices', ...lines].join('\n');
}

// The scope session the New Game flow finished: the game's latest agreed session before the job was admitted, matched
// on the agreed title when one matches. Null when the session cannot be identified, so the parent still files.
function latestAgreedChoices(db: Db, job: Pick<JobRow, 'gameId' | 'createdAt' | 'plan'>): ScopeChoices | null {
  const title = text(json(job.plan).title);
  const rows = db
    .select({
      choices: schema.scopeSessions.choices,
      scope: schema.scopeSessions.scope,
      createdAt: schema.scopeSessions.createdAt,
    })
    .from(schema.scopeSessions)
    .where(
      and(
        eq(schema.scopeSessions.gameId, job.gameId),
        eq(schema.scopeSessions.status, 'agreed'),
        lte(schema.scopeSessions.createdAt, job.createdAt),
      ),
    )
    .orderBy(desc(schema.scopeSessions.createdAt))
    .all();
  const drafts = db
    .select({
      choices: schema.gameDrafts.choices,
      scope: schema.gameDrafts.scope,
      createdAt: schema.gameDrafts.createdAt,
    })
    .from(schema.gameDrafts)
    .where(
      and(
        eq(schema.gameDrafts.gameId, job.gameId),
        inArray(schema.gameDrafts.status, ['agreed', 'promoted']),
        lte(schema.gameDrafts.createdAt, job.createdAt),
      ),
    )
    .orderBy(desc(schema.gameDrafts.createdAt))
    .all();
  const candidates = [...rows, ...drafts].sort((left, right) =>
    left.createdAt > right.createdAt ? -1 : left.createdAt < right.createdAt ? 1 : 0,
  );
  const chosen = candidates.find((row) => row.scope !== null && text(json(row.scope).title) === title) ?? candidates[0];
  if (!chosen) return null;
  const parsed = ScopeChoices.safeParse(json(chosen.choices));
  return parsed.success ? parsed.data : null;
}

// A row's JSON column, read as an object: a hand-edited or half-written column degrades the summary, never throws.
function json(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

// How deep in the catalogue's tree a pack or set sits. Everything above and below it is a plain category.
const PACK_DEPTH: Record<string, number> = { visual: 3, animation: 3, audio: 4, vfx: 4, tools: 2 };
const loose = (value: string) => value.toLowerCase().replace(/[\s_*-]+/g, ' ');

/**
 * A model may echo private catalogue choices in an otherwise public summary. Mask them here as whole terms, also in the
 * plural or joined by hyphens. Category names, numbers and single plain words, such as "Knight", say nothing private and
 * would blank out ordinary titles.
 */
function publicChoiceFormatter(choices: ScopeChoices | null) {
  const terms = new Set(
    (choices?.assetPreferences ?? [])
      .flatMap(({ id, name, note, categoryPath }) => {
        if (!categoryPath) return [id, name, note];
        const isPack = categoryPath.length === PACK_DEPTH[categoryPath[0]!];
        return isPack ? [categoryPath.at(-1), name, note] : [note];
      })
      .map(text)
      .filter((term) => /\p{L}/u.test(term) && !/^[a-z]+$/i.test(term)),
  );
  return (value: unknown, max: number): string => {
    const normalized = text(value);
    const found = loose(normalized);
    const matches = [...terms]
      .filter((term) => found.includes(loose(term)))
      .sort((a, b) => b.length - a.length)
      .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s_-]+/g, '[\\s_*-]+'));
    const redacted = matches.length
      ? normalized.replace(
          new RegExp(`(?<![a-z0-9])(?:${matches.join('|')})(?:['’]?s|es)?(?![a-z0-9])`, 'giu'),
          '[redacted]',
        )
      : normalized;
    return truncate(redacted.replace(EMAIL, '[redacted]'), max);
  };
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}
