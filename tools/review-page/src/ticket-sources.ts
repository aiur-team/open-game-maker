import { addAppPreview } from './app-preview.ts';
import { publishedPlayLink } from './published-play-link.ts';
import type { Media } from './cards.ts';
import { creatorRound, isCreatorRound, type CreatorRound } from './creator-round.ts';
import type { FeedCard } from './feeds.ts';
import {
  latestReviewPullRequest,
  prototypeReviewTake,
  waivesPrototypeReview,
  type ReviewPullRequest,
} from './uncarded.ts';
import type { Run, Source } from './sources.ts';

export type TicketSource = Omit<Source, 'aiur' | 'decideRepo'>;

function newestTimestamp(...values: (string | null | undefined)[]): string {
  return (
    values
      .filter((value): value is string => !!value && Number.isFinite(Date.parse(value)))
      .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? ''
  );
}

function reviewPullRequests(source: TicketSource, run: Run, ticket: number): ReviewPullRequest[] {
  return JSON.parse(
    run(
      source.gh ?? 'gh',
      [
        'pr',
        'list',
        '--repo',
        source.repository,
        '--state',
        'all',
        '--search',
        `#${ticket} in:body`,
        '--limit',
        '100',
        '--json',
        'body,author,number,state,updatedAt,mergedAt',
      ],
      source.checkout,
    ),
  ) as ReviewPullRequest[];
}

interface ReviewIssue {
  number: number;
  title: string;
  body: string;
  updatedAt: string;
  author?: { login: string };
  labels?: { name: string }[];
}

function reviewIssues(source: TicketSource, run: Run): ReviewIssue[] {
  return JSON.parse(
    run(
      source.gh ?? 'gh',
      [
        'issue',
        'list',
        '--repo',
        source.repository,
        '--state',
        'open',
        '--label',
        source.reviewLabel ?? 'agent:human-review',
        '--limit',
        '1000',
        '--json',
        'number,title,body,updatedAt,author,labels',
      ],
      source.checkout,
    ),
  ) as ReviewIssue[];
}

export interface ReviewTicketCard extends FeedCard {
  creatorRound?: CreatorRound;
}

/** Build cards for open review tickets with evidence or an app preview. */
export function collectReviewTickets(
  source: TicketSource,
  run: Run,
  mediaFromText: (text: string) => Media[],
  creatorOnly = false,
  hasManualCard: (ticket: number, round: CreatorRound) => boolean = () => false,
  onIncomplete?: () => void,
): ReviewTicketCard[] {
  if (creatorOnly && !source.trustedAuthors?.length) throw new Error(`No trusted authors for ${source.repository}`);
  return reviewIssues(source, run).flatMap((issue) => {
    try {
      return reviewTicket(source, run, mediaFromText, issue, creatorOnly, hasManualCard);
    } catch (error) {
      if (!onIncomplete) throw error;
      console.error(`Unable to read review round ${source.repository}#${issue.number}`);
      onIncomplete();
      return [];
    }
  });
}

type ReviewComment = { body: string; author?: { login: string }; updatedAt?: string };

function reviewComments(source: TicketSource, run: Run, issue: ReviewIssue): ReviewComment[] {
  const detail = JSON.parse(
    run(
      source.gh ?? 'gh',
      ['issue', 'view', String(issue.number), '--repo', source.repository, '--json', 'comments'],
      source.checkout,
    ),
  ) as { comments: ReviewComment[] };
  return detail.comments;
}

function reviewTicket(
  source: TicketSource,
  run: Run,
  mediaFromText: (text: string) => Media[],
  issue: ReviewIssue,
  creatorOnly: boolean,
  hasManualCard: (ticket: number, round: CreatorRound) => boolean,
): ReviewTicketCard[] {
  const trusted = (author?: { login: string }) => !!author && (source.trustedAuthors ?? []).includes(author.login);
  const comments = reviewComments(source, run, issue).filter((comment) => trusted(comment.author));
  const candidate = latestReviewPullRequest(
    reviewPullRequests(source, run, issue.number),
    issue.number,
    source.trustedAuthors ?? [],
  );
  const labels = (issue.labels ?? []).map(({ name }) => name);
  const round = creatorOnly ? creatorRound(source, run, issue.number) : undefined;
  if (creatorOnly && !round) return [];
  const latest =
    round?.after && !(Date.parse(newestTimestamp(candidate?.updatedAt, candidate?.mergedAt)) >= round.after)
      ? undefined
      : candidate;
  const manual = !!round && hasManualCard(issue.number, round);
  const waived = !!latest && waivesPrototypeReview(latest.body);
  const includePr =
    !waived ||
    /^\s*(?:Prototype review:\s*none|none\s*:)[^\n]*\b(?:mocks?|mockups?|artboards?|design boards?)\b/imu.test(
      latest?.body ?? '',
    );
  const independent = [
    ...(trusted(issue.author) && !round?.after ? [issue.body] : []),
    ...comments
      .filter(
        (comment) =>
          comment.body.includes('## Agent Workpad') &&
          (!round?.after || Date.parse(comment.updatedAt ?? '') >= round.after),
      )
      .map((comment) => comment.body),
  ];
  const texts = [...independent, ...(latest && includePr ? [latest.body] : [])];
  const requiresPlay =
    issue.labels?.some(({ name }) => /^(?:role:)?(?:gameplay|rules|feel|controls)$/i.test(name)) ||
    texts.some((text) => /<!-- gm-choice-kind:(?:gameplay|rules|feel|controls) -->/i.test(text));
  const roundPlay = [...(latest && !waived ? [latest.body] : []), ...independent]
    .map((text) => /^\s*(?:\*\*)?(?:Play|Play link):(?:\*\*)?\s*(?:\[[^\]]+\]\()?([^\s)]+)\)?/im.exec(text)?.[1])
    .map((link) => publishedPlayLink(link ?? ''))
    .find(Boolean);
  const play = latest?.state?.toUpperCase() === 'MERGED' ? undefined : roundPlay;
  /* The newest declaration wins: a worker re-runs parity and posts the new report after the old one. */
  const parity = texts
    .flatMap((text) => [...text.matchAll(/^\s*Parity:\s*(\/\S+\.json)\s*$/gim)].map((match) => match[1]!))
    .at(-1);
  const prMedia = creatorOnly && latest && includePr ? mediaFromText(latest.body) : [];
  const media = creatorOnly && prMedia.length ? prMedia : texts.flatMap((text) => mediaFromText(text || ''));
  const unique = [...new Map(media.map((item) => [item.src, item])).values()];
  const card: ReviewTicketCard = {
    key: `ticket-${source.key}-${source.id ? `${source.id}-` : ''}${issue.number}`,
    repo: source.key,
    ticket: issue.number,
    decision: '',
    title: issue.title,
    at: newestTimestamp(issue.updatedAt, latest?.mergedAt, latest?.updatedAt),
    mode: 'review',
    ...(requiresPlay ? { requiresPlay: true } : {}),
    ...(play ? { play, playSource: 'preview' as const } : {}),
    ...(creatorOnly && roundPlay ? { roundPlay } : {}),
    ...(latest?.number && !waived ? { prNumber: latest.number } : {}),
    ...(latest && !waived ? { take: prototypeReviewTake(latest.body) } : {}),
    ...(parity ? { parity } : {}),
    shared: unique,
    options: [
      { id: 'approve', label: 'Looks good', media: [] },
      { id: 'changes', label: 'Needs changes', media: [] },
    ],
    ...(source.id ? { source: source.id } : {}),
  };
  addAppPreview(card, source.appPreviewOrigin, labels);
  const requestedPreview = independent.some((text) =>
    /\b(?:review|check|look)\b[^\n]{0,80}\b(?:app|ui)\s+preview\b|\b(?:app|ui)\s+preview\b[^\n]{0,80}\b(?:review|check)\b/iu.test(
      text,
    ),
  );
  if (waived && !manual && !unique.length && !play && !(card.appPreview && requestedPreview)) return [];
  if (creatorOnly) {
    const hasPrototypeReview = !waived && /^##\s+Prototype review\s*$/imu.test(latest?.body ?? '');
    const hasEvidence = manual || (!waived && (!!play || !!roundPlay || !!prMedia.length || !!requestedPreview));
    if (!isCreatorRound(labels, texts, hasPrototypeReview, hasEvidence)) return [];
    card.creatorRound = round;
  }
  return [card];
}
