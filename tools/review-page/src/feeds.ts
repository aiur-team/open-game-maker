import { addAppPreview } from './app-preview.ts';
import type { Card, Media } from './cards.ts';
import type { Source } from './sources.ts';

export interface FeedCard extends Card {
  /** The round's own pull request and Play URL before any preview or override is applied. */
  prNumber?: number;
  roundPlay?: string;
}

/** Build supplemental executor cards from a feed of live round entries. */
export function feedCards(
  name: string,
  lines: string,
  stage: (path: string) => Media | undefined,
  sources: Source[] = [],
): FeedCard[] {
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
        pr?: number;
        prNumber?: number;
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
      const prNumber = name === 'rounds' ? (entry.prNumber ?? entry.pr) : undefined;
      const labels = entry.view_only ? [] : entry.options?.length ? entry.options : ['Like', 'Dislike'];
      const card: FeedCard = {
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
        ...(prNumber && Number.isSafeInteger(prNumber) && prNumber > 0 ? { prNumber } : {}),
        ...(prNumber && typeof entry.play === 'string' ? { roundPlay: entry.play } : {}),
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
