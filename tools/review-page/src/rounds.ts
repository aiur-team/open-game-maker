import type { Card } from './cards.ts';
import type { FeedCard } from './feeds.ts';

// A source id names a daemon, not a repository: its tickets are the repository's tickets.
const ticketOf = (card: Card) => `${card.repo}#${card.ticket}`;
const time = (card: Card) => Date.parse(card.at) || 0;
const isFeedRound = (card: Card) => card.key.startsWith('pack-rounds-');
const isTicketCard = (card: Card) => card.key.startsWith('ticket-');
// The same round posted twice: a Command names its round key, or else repeats the question and its options exactly.
// Wording alone is not enough: distinct decisions often share a prompt such as "Which is best?".
const roundOf = (card: Card) =>
  card.decision
    ? `${ticketOf(card)}#${card.round ? `key:${card.round}` : `q:${card.title.trim().toLowerCase()}:${JSON.stringify(card.options)}`}`
    : isFeedRound(card)
      ? `${ticketOf(card)}#feed`
      : undefined;

const mediaPaths = (card: Card): Set<string> => {
  const paths = new Set<string>();
  const visit = (value: unknown): void => {
    if (value && typeof value === 'object') {
      if ('src' in value && typeof value.src === 'string') paths.add(value.src);
      Object.values(value).forEach(visit);
    }
  };
  visit(card);
  return paths;
};

/**
 * One card per ticket round (#2153). The newest post of a round supersedes earlier posts of it (a Command raised twice,
 * an older live feed round), and the ticket's own card joins its Command instead of showing twice: its media is added
 * to a review card, or it is dropped when the Command already shows all of it. Blocked cards never win.
 */
export function oneCardPerRound(cards: Card[], blockedKeys: ReadonlySet<string> = new Set()): Card[] {
  const usable = (card: Card) => !!card.ticket && !blockedKeys.has(card.key) && !(card.requiresPlay && !card.play);
  const newest = new Map<string, Card>();
  for (const card of cards) {
    const round = roundOf(card);
    if (!round || !usable(card)) continue;
    const best = newest.get(round);
    if (!best || time(card) >= time(best)) newest.set(round, card);
  }
  const commands = [...newest.values()].filter((card) => card.decision);
  const merged = cards.flatMap((card) => {
    const round = roundOf(card);
    if (round && usable(card)) return newest.get(round) === card ? [card] : [];
    if (!isTicketCard(card) || !usable(card)) return [card];
    const target = commands
      .filter((command) => ticketOf(command) === ticketOf(card))
      .sort((a, b) => time(b) - time(a))
      .find((command) => {
        const existing = mediaPaths(command);
        return (
          (command.mode === 'review' &&
            (!card.play || !command.play || card.play === command.play) &&
            (!card.link || !command.link || card.link === command.link)) ||
          ((card.shared.length > 0 || !!card.play) &&
            card.shared.every((item) => existing.has(item.src)) &&
            (!card.play || card.play === command.play) &&
            (!card.link || card.link === command.link))
        );
      });
    if (!target) return [card];
    if (card.reviewAudit) target.reviewAudit = card.reviewAudit;
    if (card.take && card.take !== target.take) {
      target.take = [target.take, card.take].filter(Boolean).join('\n');
      if (time(card) > time(target)) target.at = card.at;
    }
    if (card.play && (!target.play || target.play === card.play)) {
      if (!target.play && time(card) > time(target)) target.at = card.at;
      target.play ??= card.play;
      const source = card as FeedCard;
      const destination = target as FeedCard;
      if (source.prNumber) destination.prNumber = source.prNumber;
      if (source.roundPlay) destination.roundPlay = source.roundPlay;
      if (card.playSource) target.playSource = card.playSource;
    }
    if (target.mode === 'review') {
      const shared = new Set(target.shared.map((item) => item.src));
      const added = card.shared.filter((item) => !shared.has(item.src));
      target.shared.push(...added);
      const before = [target.play, target.link, target.take];
      if (card.link) target.link ??= card.link;
      // New evidence on an answered Command must bring it back for review, so it carries the evidence's time.
      if (
        (added.length || before[0] !== target.play || before[1] !== target.link || before[2] !== target.take) &&
        time(card) > time(target)
      )
        target.at = card.at;
    }
    return [];
  });
  for (const card of merged) delete card.round;
  return merged;
}

/** Tickets that still show more than one open card, for the builder to report; the page should show none. */
export function duplicateRounds(cards: Card[]): Record<string, string[]> {
  const keys: Record<string, string[]> = {};
  for (const card of cards) if (card.ticket) (keys[ticketOf(card)] ??= []).push(card.key);
  return Object.fromEntries(Object.entries(keys).filter(([, list]) => list.length > 1));
}
