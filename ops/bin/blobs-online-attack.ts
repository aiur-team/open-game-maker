// What became of one attack in the online Blobs check: it landed, the other player cancelled it by the rules, or it got
// lost between the two pages.
import { agreement, landings, type View } from './blobs-online-play.ts';

/** One look at both pages: each player's own game, and what each player's app got from the other one. */
export type Look = { from: View; to: View; fromGot: View; toGot: View };
export type Fate = { done: 'landed' | 'cancelled' } | { done?: undefined; seen: string };

/** A chain clears step by step, and the attack goes at its end: this long after the last cells went, in the board's ticks. */
const CLEAR_TICKS = 90;

type Waiting = { from: number; strength?: number; rows?: number };
type Engine = { incoming?: Waiting[]; pending?: Waiting[]; outgoingTotal?: number };
const engine = (view: View) => (view.board?.engine ?? {}) as Engine;
const earned = (view: View) => engine(view).outgoingTotal;
const filled = ({ board }: View) => [...(board?.cells ?? '')].filter((cell) => cell !== '0').length;
const lastSum = (...views: View[]) =>
  Math.max(0, ...views.flatMap(({ sums }) => Object.keys(sums).map((key) => Number(key.split(':').at(-1)))));
const waits = ({ from, to }: Look) =>
  [...(engine(to).incoming ?? []), ...(engine(to).pending ?? [])].some(
    (attack) => attack.from === from.seat && (attack.strength ?? attack.rows ?? 0) > 0,
  );

/**
 * Follows an attack from look to look. A clear cancels an attack that still waits, so that one never lands. It counts as
 * cancelled only when all of this was seen: it waited on the other board, that board lost cells just before it went, both
 * pages name the same earned attack, and after it was gone both games agree on the whole state.
 */
export function followAttack(names: { from: string; to: string }, first: Look): (look: Look) => Fate {
  const known = new Set(first.to.attacks.map(({ id }) => id));
  let base = earned(first.from) ?? 0;
  let last = first;
  let waited = false;
  /** One that waited before this check began, or one that joined it, says nothing about the attack that is followed. */
  let older = waits(first);
  /** The board's clock at its newest clear, until the attack is gone. */
  let clearedAt: number | undefined;
  let cancelled = false;
  /** The newest sum when the attack was first seen gone. */
  let goneAt: number | undefined;
  const forget = () => {
    [waited, cancelled, clearedAt, goneAt] = [false, false, undefined, undefined];
  };
  const restarted = (now: View, before: View) => !!now.board && !!before.board && now.board.ticks < before.board.ticks;

  return (look) => {
    const { from, to, fromGot, toGot } = look;
    if (landings(to, fromGot, known).length) return { done: 'landed' };
    if (to.attacks.some(({ id, landed }) => landed && !known.has(id)))
      return { seen: `it on ${names.to}'s board only; ${names.from}'s app never got it` };
    /* A page that is loading shows no board, which says nothing about the attack. */
    if (!from.board || !to.board) return { seen: 'a page without a board' };
    if (restarted(from, last.from) || restarted(to, last.to)) {
      /* A new round drops what waited in the old one; nobody cancelled it. */
      forget();
      older = false;
      base = 0;
    }
    const { ticks } = to.board;
    if (goneAt === undefined && filled(to) < filled(last.to)) clearedAt = ticks;
    if (older) older = waits(look);
    else if (waits(look)) {
      /* One that is seen again after it was gone is a new one. */
      if (goneAt !== undefined) forget();
      waited = true;
    } else if (waited && goneAt === undefined) {
      goneAt = lastSum(from, to);
      cancelled = clearedAt !== undefined && ticks - clearedAt <= CLEAR_TICKS;
    }
    last = look;

    const [own, got] = [earned(from) ?? 0, earned(toGot) ?? 0];
    if (goneAt !== undefined && cancelled && own > base && own === got) {
      const { compared, same } = agreement(from, to, goneAt);
      if (same > 0 && same === compared) return { done: 'cancelled' };
      if (compared > same) return { seen: 'the attack gone and two games that differ' };
    }
    if (own > base && got < own)
      return { seen: `it lost: ${names.from}'s page earned it, ${names.to}'s page never got it` };
    if (goneAt !== undefined) return { seen: `it gone from ${names.to}'s board, neither landed nor cancelled` };
    if (waited) return { seen: `it waiting on ${names.to}'s board, not landed` };
    return {
      seen: own > base ? `it earned by ${names.from}, never on ${names.to}'s board` : 'no attack on that board',
    };
  };
}
