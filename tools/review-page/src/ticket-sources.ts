import { addAppPreview } from './app-preview.ts';
import { publishedPlayLink } from './published-play-link.ts';
import type { Card, Media } from './cards.ts';
import type { FeedCard } from './feeds.ts';
import {
  latestReviewPullRequest,
  prototypeReviewTake,
  waivesPrototypeReview,
  type ReviewPullRequest,
} from './uncarded.ts';
import type { Run, Source } from './sources.ts';

function newestTimestamp(...values: (string | null | undefined)[]): string {
  return (
    values
      .filter((value): value is string => !!value && Number.isFinite(Date.parse(value)))
      .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? ''
  );
}

function reviewPullRequests(source: Source, run: Run, ticket: number): ReviewPullRequest[] {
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

/** Build cards for open review tickets with evidence or an app preview. */
export function collectReviewTickets(source: Source, run: Run, mediaFromText: (text: string) => Media[]): Card[] {
  const rows = JSON.parse(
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
  ) as {
    number: number;
    title: string;
    body: string;
    updatedAt: string;
    author?: { login: string };
    labels?: { name: string }[];
  }[];
  return rows.flatMap((issue) => {
    const detail = JSON.parse(
      run(
        source.gh ?? 'gh',
        ['issue', 'view', String(issue.number), '--repo', source.repository, '--json', 'comments'],
        source.checkout,
      ),
    ) as { comments: { body: string; author?: { login: string } }[] };
    const prs = reviewPullRequests(source, run, issue.number);
    const trusted = (author?: { login: string }) => !!author && (source.trustedAuthors ?? []).includes(author.login);
    const latest = latestReviewPullRequest(prs, issue.number, source.trustedAuthors ?? []);
    const waived = !!latest && waivesPrototypeReview(latest.body);
    const includePr =
      !waived ||
      /^\s*(?:Prototype review:\s*none|none\s*:)[^\n]*\b(?:mocks?|mockups?|artboards?|design boards?)\b/imu.test(
        latest?.body ?? '',
      );
    const independent = [
      ...(trusted(issue.author) ? [issue.body] : []),
      ...detail.comments
        .filter((comment) => trusted(comment.author) && comment.body.includes('## Agent Workpad'))
        .map((comment) => comment.body),
    ];
    const texts = [...independent, ...(latest && includePr ? [latest.body] : [])];
    const requiresPlay =
      issue.labels?.some(({ name }) => /^(?:role:)?(?:gameplay|rules|feel|controls)$/i.test(name)) ||
      texts.some((text) => /<!-- gm-choice-kind:(?:gameplay|rules|feel|controls) -->/i.test(text));
    const play = (
      latest?.state?.toUpperCase() === 'MERGED' ? [] : [...(latest && !waived ? [latest.body] : []), ...independent]
    )
      .map((text) => /^\s*(?:\*\*)?(?:Play|Play link):(?:\*\*)?\s*(?:\[[^\]]+\]\()?([^\s)]+)\)?/im.exec(text)?.[1])
      .map((link) => publishedPlayLink(link ?? ''))
      .find(Boolean);
    /* The newest declaration wins: a worker re-runs parity and posts the new report after the old one. */
    const parity = texts
      .flatMap((text) => [...text.matchAll(/^\s*Parity:\s*(\/\S+\.json)\s*$/gim)].map((match) => match[1]!))
      .at(-1);
    const media = texts.flatMap((text) => mediaFromText(text || ''));
    const unique = [...new Map(media.map((item) => [item.src, item])).values()];
    const card: FeedCard = {
      key: `ticket-${source.key}-${source.id ? `${source.id}-` : ''}${issue.number}`,
      repo: source.key,
      ticket: issue.number,
      decision: '',
      title: issue.title,
      at: newestTimestamp(issue.updatedAt, latest?.mergedAt, latest?.updatedAt),
      mode: 'review',
      ...(requiresPlay ? { requiresPlay: true } : {}),
      ...(play ? { play, playSource: 'preview' as const } : {}),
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
    const labels = (issue.labels ?? []).map(({ name }) => name);
    addAppPreview(card, source.appPreviewOrigin, labels);
    const requestedPreview = independent.some((text) =>
      /\b(?:review|check|look)\b[^\n]{0,80}\b(?:app|ui)\s+preview\b|\b(?:app|ui)\s+preview\b[^\n]{0,80}\b(?:review|check)\b/iu.test(
        text,
      ),
    );
    if (waived && !unique.length && !play && !(card.appPreview && requestedPreview)) return [];
    return [card];
  });
}
