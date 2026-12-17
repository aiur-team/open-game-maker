import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { CommandError, type GmContext } from './command.js';
import { commitSha } from './look/approved-state-receipt.js';
import { comparisonReceipt, requireScreenComparisons } from './review-approval-evidence.js';
import { stagedReviewTarget } from './review-card-target.js';
import { workRead } from './work-io.js';

const ticketId = /^[1-9]\d{0,15}$/u;
const repoName = /^[\w.-]+\/[\w.-]+$/u;
const hasText = z
  .string()
  .max(8_000)
  .refine((value) => Boolean(value.trim()), 'cannot be blank');
const creatorFeedbackSchema = z.object({
  source: z.string().max(512),
  answers: z
    .array(z.object({ quote: hasText, response: hasText }).strict())
    .min(1)
    .max(32),
});
const comparisonPath = z.string().min(1).max(256);
const cardEvidence = z.object({
  repo: z.string(),
  ticket: z.union([z.string(), z.number().int()]).transform(String).pipe(z.string().regex(ticketId)),
  creator_feedback: creatorFeedbackSchema,
  game: z.string().optional(),
  game_slug: z.string().optional(),
  screen: z.string().optional(),
  play_scenario: z.string().optional(),
  pr: z.union([z.number(), z.string()]).optional(),
  link: z.string().optional(),
  approved_screen: z
    .string()
    .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/u)
    .optional(),
  approved_comparison: z.union([comparisonPath, z.array(comparisonPath).min(1).max(16)]).optional(),
  approved_candidate_head: commitSha.optional(),
  approved_comparison_source: z.url().max(512).optional(),
  approved_comparison_note: hasText.optional(),
  sha: commitSha.optional(),
});
type CardEvidence = z.infer<typeof cardEvidence>;
const issueRecord = z.object({
  html_url: z.string(),
  user: z.object({ login: z.string() }),
  body: z.string().nullable(),
  created_at: z.iso.datetime(),
});
type IssueRecord = z.infer<typeof issueRecord>;

function sourceRepo(value: string): string {
  if (value === 'core') return 'its-everdred/open-game-maker';
  if (value === 'og' || value === 'open-games') return 'its-everdred/open-games';
  if (!repoName.test(value) || value.split('/').some((part) => part === '.' || part === '..'))
    throw new CommandError('review card needs its GitHub repository');
  return value;
}

function isRelayedCreatorFeedback(record: IssueRecord): boolean {
  return /^\s*(?:## Creator feedback\b|Kevin,\s|Kevin['’]s review of\s)/iu.test(record.body ?? '');
}

function relayedNotes(source: IssueRecord): string[] {
  if (!isRelayedCreatorFeedback(source)) return [];
  return [...(source.body ?? '').matchAll(/^\s*[-*] [^\n]+?:\s*(?:"([^"\n]+)"|“([^”\n]+)”)/gmu)].map(
    (match) => (match[1] ?? match[2])!,
  );
}

function readGitHub(ctx: GmContext, ...args: string[]) {
  return workRead(ctx, 'gh', ['api', '--cache', '60s', ...args]);
}

function owner(repository: string): string {
  return repository.split('/')[0]!.toLowerCase();
}

async function verifySource(
  ctx: GmContext,
  repository: string,
  ticket: string,
  feedback: z.infer<typeof creatorFeedbackSchema>,
) {
  const issueUrl = `https://github.com/${repository}/issues/${ticket}`;
  const commentMatch = /^#issuecomment-[1-9]\d*$/u.test(feedback.source.slice(issueUrl.length));
  const issueSource = feedback.source === issueUrl;
  if (!issueSource && !(feedback.source.startsWith(issueUrl) && commentMatch))
    throw new CommandError('creator_feedback.source must link to the card ticket or one of its comments');
  const endpoint = `repos/${repository}/issues/${ticket}`;
  const comments = (await readGitHub(ctx, '--paginate', `${endpoint}/comments?per_page=100`, '--jq', '.[] | tojson'))
    .split('\n')
    .filter(Boolean)
    .map((line) => issueRecord.parse(JSON.parse(line)));
  const creator = owner(repository);
  const authoredByCreator = (record: IssueRecord) => record.user.login.toLowerCase() === creator;
  const index = comments.findIndex((comment) => comment.html_url === feedback.source);
  const source = issueSource ? issueRecord.parse(JSON.parse(await readGitHub(ctx, endpoint))) : comments[index];
  if (!source || source.html_url !== feedback.source || !authoredByCreator(source))
    throw new CommandError('creator feedback source must come from the repository owner or its review relay');
  const sourceTime = Date.parse(source.created_at);
  if (
    comments.some(
      (record, commentIndex) =>
        record.html_url !== source.html_url &&
        authoredByCreator(record) &&
        isRelayedCreatorFeedback(record) &&
        (issueSource ||
          Date.parse(record.created_at) > sourceTime ||
          (record.created_at === source.created_at && commentIndex > index)),
    )
  )
    throw new CommandError('newer creator feedback is present on the card ticket');
  if (feedback.answers.some(({ quote }) => !source.body?.includes(quote)))
    throw new CommandError('each creator feedback quote must appear verbatim at its source');
  if (relayedNotes(source).some((note) => !feedback.answers.some(({ quote }) => note.includes(quote))))
    throw new CommandError('each quoted note in the creator’s relayed verdict needs a response');
  if (new Set(feedback.answers.map(({ quote }) => quote)).size !== feedback.answers.length)
    throw new CommandError('each creator feedback quote needs one response');
}

async function comparisonFile(folder: string, file: string) {
  if (isAbsolute(file) || file.split(/[\\/]/u).some((part) => ['.', '..', ''].includes(part)))
    throw new CommandError('approved_comparison must be staged inside the card directory');
  const path = await realpath(resolve(folder, file)).catch(() => undefined);
  if (!path || /^(?:\.\.(?:[/\\]|$))/u.test(relative(folder, path)))
    throw new CommandError('approved_comparison must be staged inside the card directory');
  return readFile(path);
}

async function verifyLegacyApproval(ctx: GmContext, repository: string, card: CardEvidence) {
  const source = card.approved_comparison_source;
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)(?:#issuecomment-([1-9]\d*))?$/u.exec(
    source ?? '',
  );
  if (!match || !card.approved_comparison_note || owner(sourceRepo(match[1]!)) !== owner(repository))
    throw new CommandError('an earlier comparison needs its creator approval permalink and a note on what it compares');
  const [, approvalRepo, issue, comment] = match;
  const path = `repos/${approvalRepo}/issues/${comment ? `comments/${comment}` : issue}`;
  const approved = issueRecord.parse(JSON.parse(await readGitHub(ctx, path)));
  if (approved.html_url !== source || approved.user.login.toLowerCase() !== owner(repository))
    throw new CommandError('the comparison’s approval must link to its creator decision');
}

async function verifyComparison(folder: string, file: string, card: CardEvidence, required: boolean, head?: string) {
  const bytes = await comparisonFile(folder, file);
  const metadata = await sharp(bytes)
    .metadata()
    .catch(() => undefined);
  if (metadata?.format !== 'png' || !metadata.width || !metadata.height)
    throw new CommandError('approved_comparison must be a PNG sheet');
  let proof: ReturnType<typeof comparisonReceipt> | undefined;
  if (required || card.approved_screen) {
    const document = await comparisonFile(folder, `${file}.json`).catch(() => undefined);
    if (!document)
      throw new CommandError(
        'approved_comparison needs a passing gm check approved-state receipt for this screen, PNG and head',
      );
    proof = comparisonReceipt(document, bytes, head ?? card.approved_candidate_head ?? card.sha, card.approved_screen);
  }
  return { proof, file, note: card.approved_comparison_note ?? 'Approved round (left) · This round (right)' };
}

/** Validates staged PR-look card evidence before the Executor's relay shows it to the creator. */
export async function checkReviewCard(ctx: GmContext, pathname: string, gamesRoot?: string) {
  const result = cardEvidence.safeParse(JSON.parse(await readFile(pathname, 'utf8')));
  if (!result.success)
    throw new CommandError(result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  const card = result.data;
  const repository = sourceRepo(card.repo);
  const target =
    gamesRoot &&
    (await stagedReviewTarget(
      gamesRoot,
      repository,
      {
        ticket: card.ticket,
        game: card.game ?? card.game_slug,
        pr: card.pr ?? card.link,
        identifiers: [card.approved_screen, card.screen, card.play_scenario].flatMap((value) => value ?? []),
      },
      (...args) => readGitHub(ctx, ...args),
    ));
  const locks = target ? target.locks : [];
  if ((locks.length || card.approved_screen) && !card.approved_comparison)
    throw new CommandError('a locked screen requires an approved_comparison sheet');
  const comparisons = [card.approved_comparison ?? []].flat();
  const folder = await realpath(dirname(pathname));
  const verified = await Promise.all(
    comparisons.map((file) => verifyComparison(folder, file, card, !!locks.length, target ? target.head : undefined)),
  );
  requireScreenComparisons(
    locks,
    verified.flatMap(({ proof }) => proof ?? []),
  );
  if (verified.length && !locks.length && !card.approved_screen) await verifyLegacyApproval(ctx, repository, card);
  const approvedComparisons = verified.map(({ file, note }) => ({ file, note }));
  await verifySource(ctx, repository, card.ticket, card.creator_feedback);
  return {
    creatorFeedback: card.creator_feedback,
    ...(approvedComparisons.length ? { approvedComparisons } : {}),
  };
}
