import type { InputHand } from './input-hands';

/** The next life has to come within this: some twenty presses, or eight on the slowest host. */
const GO_ON_MS = 45_000;
/** Between two presses, so that none skips a card that just came. */
const PRESS_GAP_MS = 600;

/**
 * Goes on from a card or a lost life as a player does: closes the app's text box and presses the way into play until
 * `there`. From the title it goes the whole way, elsewhere only what comes after the start. False when time runs out.
 */
export async function goOn(
  hand: InputHand,
  { first, rest, start }: { first: readonly string[]; rest: readonly string[]; start?: string | undefined },
  there: () => Promise<boolean>,
): Promise<boolean> {
  const way = [...first, ...rest];
  const after = Math.min(rest.length ? first.length : 1, way.length - 1);
  let next = after;
  for (const end = Date.now() + GO_ON_MS; Date.now() < end;) {
    if (await there()) return true;
    if (await hand.uncover()) {
      await hand.page.waitForTimeout(PRESS_GAP_MS);
      continue;
    }
    if (start && (await hand.shows(start)) === true) next = 0;
    const step = way[next];
    next = next + 1 < way.length ? next + 1 : after;
    /* A button that is gone this moment comes back, or another one goes on. */
    if (step) await hand.step(step).catch(() => undefined);
    await hand.page.waitForTimeout(PRESS_GAP_MS);
  }
  return there();
}
