import { addAppPreview } from './app-preview.ts';
import { publishedPlayLink } from './published-play-link.ts';
import type { Card, Command, Media } from './cards.ts';
import { commandCard } from './cards.ts';
import { InvalidAudioError } from './media.ts';

export interface Source {
  key: string;
  checkout: string;
  repository: string;
  aiur: string;
  gh?: string;
  decideRepo: string;
  id?: string;
  reviewLabel?: string;
  repair?: string;
  repairConfig?: string;
  trustedAuthors?: string[];
  appPreviewOrigin?: string;
}
export type Run = (program: string, args: string[], cwd: string) => string;

function readWithRetry(run: Run, program: string, args: string[], cwd: string): string {
  try {
    return run(program, args, cwd);
  } catch {
    return run(program, args, cwd);
  }
}

/** Fetch all open creator Commands; an unavailable source fails the build closed. */
export function collectCommands(
  source: Source,
  run: Run,
  media: (items: unknown[]) => Media[],
  quarantine?: (entry: {
    repo: string;
    source?: string;
    ticket: number;
    decision: string;
    version?: number;
    reason: string;
  }) => void,
): Card[] {
  const listing = readWithRetry(run, source.aiur, ['commands', '--filter', 'open'], source.checkout);
  if (!listing.includes('Commands captured')) throw new Error(`Cannot read Commands for ${source.key}`);
  const ids = [...listing.matchAll(/^(dec_[0-9a-f]+)\s+Needs you\b/gm)].map((match) => match[1]!);
  return ids.flatMap((id) => {
    const response = JSON.parse(readWithRetry(run, source.aiur, ['commands', id, '--json'], source.checkout)) as {
      data?: { selected?: Command };
    };
    const selected = response.data?.selected;
    if (!selected || selected.decision_id !== id) throw new Error(`Cannot read Command ${id}`);
    const creator =
      selected.audience === 'creator' ||
      selected.context?.long_context_markdown?.includes('<!-- gm-audience:creator -->') === true;
    const executorRoute = [selected.route ?? selected.context?.route, selected.kind].some(
      (value) =>
        typeof value === 'string' && /^(executor|dispatch|claim|tracker|budget|ci)/i.test(value.replace(/[- ]/g, '_')),
    );
    if (
      selected.audience === 'executor' ||
      executorRoute ||
      (selected.authority === 'supervisor_allowed' && !creator) ||
      (selected.context?.authority_basis !== undefined && selected.context.authority_basis !== 'product') ||
      /^(dispatch stopped|rework_claim|tracker|claim|orphaned|budget|CI\b)|dispatch stopped|:rework_claim|orphaned_claim|tracker retry/i.test(
        selected.question,
      )
    )
      return [];
    let card: Card;
    try {
      card = commandCard(source.key, selected, media);
    } catch (error) {
      const isAudioItem = (item: unknown) => {
        if (!item || typeof item !== 'object') return false;
        const value = item as { kind?: unknown; mime_type?: unknown; locator?: { value?: unknown } };
        return (
          value.kind === 'audio' ||
          (typeof value.mime_type === 'string' && value.mime_type.toLowerCase().startsWith('audio/')) ||
          (typeof value.locator?.value === 'string' && /\.(?:mp3|wav|ogg|oga|m4a)(?:\?|$)/i.test(value.locator.value))
        );
      };
      const isAudio =
        selected.context?.long_context_markdown?.includes('<!-- gm-choice-kind:audio -->') ||
        selected.media?.some(isAudioItem) ||
        selected.options?.some((option) => option.media?.some(isAudioItem));
      const reason = error instanceof Error ? error.message : String(error);
      const confirmedMissing =
        error instanceof InvalidAudioError ||
        reason.includes('has no playable audio') ||
        reason === 'Command media is missing, unsupported, or outside the allowed roots';
      if (
        quarantine &&
        isAudio &&
        confirmedMissing &&
        Date.parse(selected.created_at) < Date.parse('2026-12-01T03:01:05Z')
      ) {
        quarantine({
          repo: source.key,
          ...(source.id ? { source: source.id } : {}),
          ticket: Number(String(selected.ticket.identifier).replace(/^#/, '')) || 0,
          decision: id,
          ...(selected.version === undefined ? {} : { version: selected.version }),
          reason,
        });
        return [];
      }
      throw new Error(`Command ${id}: ${reason}`, { cause: error });
    }
    if (source.id) card.source = source.id;
    return [card];
  });
}

/** Build supplemental executor cards from a feed of live round entries. */
export function feedCards(
  name: string,
  lines: string,
  stage: (path: string) => Media | undefined,
  sources: Source[] = [],
): Card[] {
  const engineGated = ['weapons', 'armor', 'pixel-preview'].includes(name);
  const feedLabels: Record<string, string> = {
    weapons: 'weapons',
    armor: 'armor',
    'pixel-preview': 'pixel preview',
    'tool-trials': 'tool trial',
    humble: 'Humble Bundle',
    site: 'live site',
    rounds: 'round',
  };
  return lines
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      const entry = JSON.parse(line) as {
        key: string;
        title?: string;
        repo?: string;
        ticket?: number;
        engine_image?: string;
        image?: string;
        images?: string[];
        options?: string[];
        view_only?: boolean;
        at?: string;
        play?: string;
        preview_url?: string;
        link?: string;
        price?: string;
        licence?: string;
        notes?: string;
        plain_title?: boolean;
      };
      if (!entry.key) throw new Error(`Feed ${name} contains a card without a key`);
      const engine = entry.engine_image ? stage(entry.engine_image) : undefined;
      if (engineGated && !engine) return [];
      const items = [engine, ...(entry.image ? [stage(entry.image)] : []), ...(entry.images ?? []).map(stage)].filter(
        (item): item is Media => !!item,
      );
      const shared = [...new Map(items.map((item) => [item.src, item])).values()];
      const play = entry.preview_url ?? entry.play;
      const labels = entry.view_only ? [] : entry.options?.length ? entry.options : ['Like', 'Dislike'];
      const card: Card = {
        key: `pack-${name}-${entry.key.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 80)}`,
        repo: entry.repo ?? 'core',
        ticket: entry.ticket ?? 0,
        decision: '',
        title: entry.plain_title
          ? (entry.title ?? entry.key)
          : `${entry.title ?? entry.key} — ${feedLabels[name] ?? name}`,
        at: entry.at ?? '',
        mode: 'review',
        shared,
        ...(play?.startsWith('https://') ? { play } : {}),
        ...(entry.preview_url?.startsWith('https://') ? { playSource: 'preview' as const } : {}),
        ...(entry.link?.startsWith('https://') ? { link: entry.link } : {}),
        ...(name === 'humble' ? { top: 1, big: 1 } : {}),
        take: [entry.price, entry.licence, entry.notes].filter(Boolean).join(' · '),
        options: labels.map((label) => ({ id: label.toLowerCase().replace(/[^a-z0-9]/g, '-'), label, media: [] })),
      };
      if (name === 'rounds' && card.link) {
        addAppPreview(card, sources.find((source) => source.key === card.repo && !source.id)?.appPreviewOrigin, []);
      }
      return shared.length || name === 'humble' || card.play || card.appPreview ? [card] : [];
    });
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
    const prs = JSON.parse(
      run(
        source.gh ?? 'gh',
        [
          'pr',
          'list',
          '--repo',
          source.repository,
          '--state',
          'open',
          '--search',
          `#${issue.number} in:body`,
          '--limit',
          '100',
          '--json',
          'body,author',
        ],
        source.checkout,
      ),
    ) as { body: string; author?: { login: string } }[];
    const reference = new RegExp(`#${issue.number}(?!\\d)`);
    const trusted = (author?: { login: string }) => !!author && (source.trustedAuthors ?? []).includes(author.login);
    const texts = [
      ...(trusted(issue.author) ? [issue.body] : []),
      ...detail.comments
        .filter((comment) => trusted(comment.author) && comment.body.includes('## Agent Workpad'))
        .map((comment) => comment.body),
      ...prs.filter((pr) => trusted(pr.author) && reference.test(pr.body)).map((pr) => pr.body),
    ];
    const requiresPlay =
      issue.labels?.some(({ name }) => /^(?:role:)?(?:gameplay|rules|feel|controls)$/i.test(name)) ||
      texts.some((text) => /<!-- gm-choice-kind:(?:gameplay|rules|feel|controls) -->/i.test(text));
    const play = texts
      .map((text) => /^\s*(?:Play|Play link):\s*(?:\[[^\]]+\]\()?([^\s)]+)\)?/im.exec(text)?.[1])
      .map((link) => publishedPlayLink(link ?? ''))
      .find(Boolean);
    /* The newest declaration wins: a worker re-runs parity and posts the new report after the old one. */
    const parity = texts
      .flatMap((text) => [...text.matchAll(/^\s*Parity:\s*(\/\S+\.json)\s*$/gim)].map((match) => match[1]!))
      .at(-1);
    const media = texts.flatMap((text) => mediaFromText(text || ''));
    const unique = [...new Map(media.map((item) => [item.src, item])).values()];
    const card: Card = {
      key: `ticket-${source.key}-${source.id ? `${source.id}-` : ''}${issue.number}`,
      repo: source.key,
      ticket: issue.number,
      decision: '',
      title: issue.title,
      at: issue.updatedAt,
      mode: 'review',
      ...(requiresPlay ? { requiresPlay: true } : {}),
      ...(play ? { play, playSource: 'preview' as const } : {}),
      ...(parity ? { parity } : {}),
      shared: unique,
      options: [
        { id: 'approve', label: 'Looks good', media: [] },
        { id: 'changes', label: 'Needs changes', media: [] },
      ],
      ...(source.id ? { source: source.id } : {}),
    };
    addAppPreview(
      card,
      source.appPreviewOrigin,
      (issue.labels ?? []).map(({ name }) => name),
    );
    return unique.length || play || requiresPlay || card.appPreview ? [card] : [];
  });
}
