import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, resolve } from 'node:path';
import type { Media } from './cards.ts';
import { publishedPlayLink, releasedPlayLink } from './published-play-link.ts';
import { copyReviewMedia } from './relay-media.ts';
import type { Run } from './sources.ts';
import { textMedia } from './text-media.ts';
import { collectReviewTickets, type ReviewTicketCard, type TicketSource } from './ticket-sources.ts';

export interface DiscoveryConfig {
  sources: TicketSource[];
  mediaRoots: string[];
  cardsDir: string;
  /** Private map of exact current-round Play URLs established by a passing phone check and release provenance. */
  playLinks?: Record<string, { round: string; url: string }>;
}

export interface DiscoveredRound {
  repo: string;
  ticket: number;
  cardIds: string[];
  expectations?: Record<string, CardExpectation>;
}

interface CardExpectation {
  play?: string;
  mediaCount: number;
}

export interface DiscoveryDeps {
  fetch?: typeof fetch;
  now?: () => number;
  verifyPlay?: (candidate: { repo: string; ticket: number; round: string; url: string }) => Promise<string | undefined>;
  onIncomplete?: () => void;
}
interface DiskCard {
  repo: string;
  ticket: number;
  id: string;
  at: number;
  discoveryRound?: string;
  expectation?: CardExpectation;
}

function cardId(folder: string, bytes: Uint8Array): string {
  // The same content-addressed ID consumed by the OGM card source in #3441.
  return `dec_${createHash('sha256').update('ogm-card\0').update(folder).update('\0').update(bytes).digest('hex').slice(0, 16)}`;
}

function readCards(dir: string): DiskCard[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory() || !/^[\w.-]+$/u.test(entry.name) || entry.name.startsWith('.discovery-')) return [];
    const path = join(dir, entry.name, 'card.json');
    try {
      const info = statSync(path);
      if (!info.isFile() || info.size > 256 * 1024 || realpathSync(path) !== resolve(path)) return [];
      const bytes = readFileSync(path);
      const card = JSON.parse(bytes.toString('utf8')) as {
        repo?: unknown;
        ticket?: unknown;
        title?: unknown;
        discoveryRound?: unknown;
        kind?: unknown;
        options?: unknown[];
        media?: unknown[];
        play?: unknown;
      };
      if (
        typeof card.repo !== 'string' ||
        !/^[\w.-]+\/[\w.-]+$/u.test(card.repo) ||
        !Number.isSafeInteger(Number(card.ticket)) ||
        Number(card.ticket) <= 0 ||
        typeof card.title !== 'string' ||
        !card.title.trim()
      )
        return [];
      if (card.kind === 'question' && (!Array.isArray(card.options) || card.options.length < 2)) return [];
      return [
        {
          repo: card.repo.toLowerCase(),
          ticket: Number(card.ticket),
          id: cardId(entry.name, bytes),
          at: info.mtimeMs,
          ...(typeof card.discoveryRound === 'string'
            ? {
                discoveryRound: card.discoveryRound,
                expectation: {
                  mediaCount: Array.isArray(card.media) ? card.media.length : 0,
                  ...(typeof card.play === 'string' ? { play: card.play } : {}),
                },
              }
            : {}),
        },
      ];
    } catch {
      return [];
    }
  });
}

function evidenceKind(path: string): Media['kind'] | undefined {
  const ext = extname(path).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return 'img';
  if (['.mp4', '.webm', '.mov'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.ogg', '.m4a'].includes(ext)) return 'audio';
  return undefined;
}

const generationId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** A live verification is bound to the same URL and the exact generation seen by the phone check. */
function checkedUrl(declared: string, result: string | undefined): string | undefined {
  const valid = publishedPlayLink(result ?? '');
  if (!valid) return undefined;
  const expected = new URL(declared);
  const checked = new URL(valid);
  if (!expected.pathname.startsWith('/live/')) return expected.href === checked.href ? valid : undefined;
  const pin = checked.searchParams.get('generation');
  if (!pin || !generationId.test(pin) || checked.searchParams.getAll('generation').length !== 1) return undefined;
  if (
    expected.searchParams.getAll('generation').length > 1 ||
    (expected.searchParams.has('generation') && expected.searchParams.get('generation') !== pin)
  )
    return undefined;
  for (const url of [expected, checked]) {
    url.searchParams.delete('generation');
    url.searchParams.sort();
  }
  return expected.href === checked.href ? valid : undefined;
}

function verifiedPlay(card: ReviewTicketCard, links: DiscoveryConfig['playLinks']): string | undefined {
  const receipt = links?.[card.key];
  if (receipt?.round !== card.creatorRound?.id) return undefined;
  const link = publishedPlayLink(receipt?.url ?? '');
  if (!link) return undefined;
  const target = new URL(link);
  const declared = URL.parse(card.roundPlay ?? card.play ?? '');
  if (declared && target.searchParams.get('scenario') !== declared.searchParams.get('scenario')) return undefined;
  const game = declared?.pathname.match(/^\/g\/([^/]+)/u)?.[1];
  if (game && target.pathname.split('/')[2] !== game) return undefined;
  if (!card.play && !releasedPlayLink(link)) return undefined;
  if (card.play && new URL(card.play).pathname.startsWith('/live/')) return checkedUrl(card.play, link);
  if (card.play && !releasedPlayLink(link) && link !== card.play) return undefined;
  return link;
}

async function generateCard(
  config: DiscoveryConfig,
  source: TicketSource,
  card: ReviewTicketCard,
  roots: string[],
  request: typeof fetch,
  play: string | undefined,
): Promise<{ id: string; expectation: CardExpectation } | undefined> {
  if (card.requiresPlay && !play) return undefined;
  const round = card.creatorRound!;
  const repo = source.repository.toLowerCase();
  const folder = `fallback-${repo.replace('/', '-')}-${card.ticket}-${round.id}`;
  const destination = join(config.cardsDir, folder);
  const stage = mkdtempSync(join(config.cardsDir, '.~discovery-'));
  try {
    const media = await copyReviewMedia(card.shared, stage, roots, request);
    if ((card.shared.length && !media.length) || (!media.length && !play)) return undefined;
    const notes = [
      card.take ?? 'Review the current build.',
      ...(play ? [] : ['Play check or current release confirmation pending.']),
      ...(media.length ? [] : ['No review images available yet.']),
      ...(card.appPreview ? [`App preview: ${card.appPreview}`] : []),
    ].join('\n\n');
    const value = {
      repo,
      ticket: card.ticket,
      title: card.title,
      kind: 'review',
      notes,
      discoveryRound: round.id,
      ...(card.prNumber ? { pr: card.prNumber } : {}),
      ...(play ? { play } : {}),
      media,
      options: ['Looks good', 'Needs changes'],
    };
    const bytes = Buffer.from(JSON.stringify(value, null, 2));
    writeFileSync(join(stage, 'card.json'), bytes, { mode: 0o600 });
    // The directory becomes visible as one complete round. Another run can only win with its own complete round.
    try {
      renameSync(stage, destination);
    } catch (error) {
      if (!existsSync(join(destination, 'card.json'))) throw error;
      // A competing process may have different evidence. It will be discovered on the next scan.
      if (!readFileSync(join(destination, 'card.json')).equals(bytes)) return undefined;
    }
    return {
      id: cardId(folder, readFileSync(join(destination, 'card.json'))),
      expectation: { mediaCount: media.length, ...(play ? { play } : {}) },
    };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function collectRounds(config: DiscoveryConfig, run: Run, existing: DiskCard[], deps: DiscoveryDeps) {
  const media = textMedia(
    {
      stage: (path) => {
        const kind = evidenceKind(path);
        return kind ? { kind, src: path } : undefined;
      },
    },
    [],
  );
  const incomplete = () => deps.onIncomplete?.();
  return config.sources.flatMap((source) => {
    try {
      const cards = collectReviewTickets(
        source,
        run,
        media,
        true,
        (ticket, round) =>
          existing.some(
            (item) =>
              item.repo === source.repository.toLowerCase() &&
              item.ticket === ticket &&
              !item.discoveryRound &&
              item.at >= round.after,
          ),
        incomplete,
      );
      return cards.map((card) => ({ source, card }));
    } catch {
      console.error(`Unable to read review source ${source.repository}`);
      incomplete();
      return [];
    }
  });
}

/** A session-free scan of human-review labels, using the existing relay card.json contract. */
export async function discoverReviewCards(
  config: DiscoveryConfig,
  run: Run,
  deps: DiscoveryDeps = {},
): Promise<DiscoveredRound[]> {
  mkdirSync(config.cardsDir, { recursive: true });
  const dir = realpathSync(config.cardsDir);
  const roots = config.mediaRoots.map((path) => realpathSync(path));
  const existing = readCards(dir);
  const rounds = collectRounds(config, run, existing, deps);
  const pending: { source: TicketSource; card: ReviewTicketCard; result: DiscoveredRound }[] = [];
  const result: DiscoveredRound[] = [];
  for (const { source, card } of rounds) {
    const repo = source.repository.toLowerCase();
    const round = card.creatorRound!;
    const matches = existing.filter(
      (item) =>
        item.repo === repo &&
        item.ticket === card.ticket &&
        (item.discoveryRound ? item.discoveryRound === round.id : item.at >= round.after),
    );
    const expectations = Object.fromEntries(
      matches.flatMap((item) => (item.expectation ? [[item.id, item.expectation]] : [])),
    );
    const row: DiscoveredRound = {
      repo,
      ticket: card.ticket,
      cardIds: matches.map((item) => item.id),
      ...(Object.keys(expectations).length ? { expectations } : {}),
    };
    result.push(row);
    if (!row.cardIds.length) pending.push({ source, card, result: row });
  }
  const needsCheck = (card: ReviewTicketCard) => !verifiedPlay(card, config.playLinks) && !!card.play;
  const stage = async (item: (typeof pending)[number], check: boolean) => {
    const { source, card, result: row } = item;
    try {
      let play = verifiedPlay(card, config.playLinks);
      if (!play && check && card.play) {
        const checked = await deps.verifyPlay?.({
          repo: row.repo,
          ticket: row.ticket,
          round: card.creatorRound!.id,
          url: card.play,
        });
        play = checkedUrl(card.play, checked);
      }
      const generated = await generateCard(
        { ...config, cardsDir: dir },
        source,
        card,
        roots,
        deps.fetch ?? fetch,
        play,
      );
      if (generated) {
        row.cardIds.push(generated.id);
        row.expectations = { ...row.expectations, [generated.id]: generated.expectation };
      }
    } catch {
      // Keep the missing round in the audit even when staging fails.
      console.error(`Unable to stage review for ${row.repo}#${row.ticket}`);
    }
  };
  // Publish rounds with usable evidence before spending time checking other rounds' Play URLs.
  await stageQueue(
    pending.filter(({ card }) => !needsCheck(card)),
    (item) => stage(item, false),
  );
  const checked = pending.filter(({ card }) => needsCheck(card));
  // Rotate the retry queue so repeatedly failing checks cannot starve later candidates across timer runs.
  const offset = Math.floor((deps.now?.() ?? Date.now()) / 60_000) % Math.max(1, checked.length);
  await stageQueue([...checked.slice(offset), ...checked.slice(0, offset)], (item) => stage(item, true));
  return result;
}

async function stageQueue<T>(items: T[], stage: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) await stage(items[cursor++]!);
  };
  await Promise.all([worker(), worker()]);
}
