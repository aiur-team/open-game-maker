import type { Card } from './cards.ts';
import type { FeedCard } from './feeds.ts';
import { BUILD_LINK, publishedPlayLink, releasedPlayLink } from './published-play-link.ts';
import type { Run, Source } from './sources.ts';

function isDraftPlay(url: URL | null): boolean {
  return !!url && (url.pathname.startsWith('/live/') || BUILD_LINK.test(url.pathname) || url.searchParams.has('build'));
}

/** Apply the private Play map and enforce published links for merged game rounds. */
export function resolvePlay(cards: FeedCard[], overrides: Record<string, string>, sources: Source[], run: Run): void {
  const mergedByPr = new Map<string, boolean>();
  const isMerged = (card: Card, pr: number): boolean => {
    const source = sources.find((item) => item.key === card.repo && item.id === card.source);
    if (!source) throw new Error(`Unknown repository for Play link on ${card.key}`);
    const key = `${source.repository}#${pr}`;
    const known = mergedByPr.get(key);
    if (known !== undefined) return known;
    const { state } = JSON.parse(
      run(
        source.gh ?? 'gh',
        ['pr', 'view', String(pr), '--repo', source.repository, '--json', 'state'],
        source.checkout,
      ),
    ) as { state: string };
    if (state !== 'MERGED' && state !== 'OPEN' && state !== 'CLOSED') throw new Error(`Unknown PR state for ${key}`);
    const merged = state === 'MERGED';
    mergedByPr.set(key, merged);
    return merged;
  };

  for (const card of cards) {
    const { playSource, prNumber, roundPlay } = card;
    if (!prNumber) delete card.playSource;
    const override = overrides[card.key];
    const play = playSource ? card.play : (override ?? card.play);
    const target = URL.parse(play ?? '');
    const supplied = URL.parse(card.play ?? '');
    const round = URL.parse(roundPlay ?? '');
    const draftFields = (['link', 'appPreview'] as const).filter((field) => isDraftPlay(URL.parse(card[field] ?? '')));
    const gamePlay =
      releasedPlayLink(roundPlay) ||
      playSource === 'preview' ||
      isDraftPlay(round) ||
      isDraftPlay(supplied) ||
      isDraftPlay(target) ||
      draftFields.length > 0;
    if (prNumber && gamePlay && isMerged(card, prNumber)) {
      const draftField = draftFields[0];
      const original = round ?? supplied ?? URL.parse((draftField && card[draftField]) ?? '');
      const game = original?.pathname.match(/^\/g\/([^/]+)(?:\/|$)/u)?.[1];
      const scenario = supplied?.searchParams.get('scenario') ?? original?.searchParams.get('scenario');
      const release = [roundPlay, override, card.play]
        .map(releasedPlayLink)
        .find(
          (link) =>
            link &&
            (!scenario || link.searchParams.get('scenario') === scenario) &&
            (!game || link.pathname.split('/')[2] === game),
        );
      for (const field of draftFields) delete card[field];
      if (release) {
        card.play = release.href;
        delete card.playUnchecked;
      } else {
        delete card.play;
        card.playUnchecked = true;
      }
    } else if (!playSource && override) {
      if (target?.protocol !== 'https:') throw new Error(`Invalid play link for ${card.key}`);
      const overridePlay = card.requiresPlay ? publishedPlayLink(target.href) : target.href;
      if (overridePlay) card.play = overridePlay;
      else delete card.play;
    }
  }
}
