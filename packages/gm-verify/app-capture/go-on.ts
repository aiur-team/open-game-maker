import type { InputHand } from './input-hands';

/** The next life has to come within this: some twenty presses take 20 seconds, and three times as long on a busy host. */
const GO_ON_MS = 60_000;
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
  if (!way.length) return there();
  const after = Math.min(rest.length ? first.length : 1, way.length - 1);
  /* A title that the press before is just leaving takes no other. */
  const titleStays = async () => {
    if ((await hand.shows(start!)) !== true) return false;
    await hand.page.waitForTimeout(PRESS_GAP_MS / 2);
    return (await hand.shows(start!)) === true;
  };
  let next = after;
  for (const end = Date.now() + GO_ON_MS; Date.now() < end;) {
    if (await there()) return true;
    if (await hand.uncover()) {
      await hand.page.waitForTimeout(PRESS_GAP_MS);
      /* The game may take the name itself then: a letter and the end of it. */
      await hand.step(way[after]!, PRESS_GAP_MS).catch(() => undefined);
      await hand.enterName();
      next = after;
    }
    if (start && (await titleStays())) next = 0;
    const step = way[next]!;
    next = next + 1 < way.length ? next + 1 : after;
    /* A button that is gone this moment comes back, or another one goes on. */
    await hand.step(step, PRESS_GAP_MS).catch(() => undefined);
    if (next === after) await hand.enterName();
    await hand.page.waitForTimeout(PRESS_GAP_MS);
  }
  return there();
}
