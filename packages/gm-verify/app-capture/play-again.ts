import { INPUT_CASES, type InputCase, type InputResult } from '../src/qa/input-check';

/** So many times as long a part may take when it is played again without a result. */
const LONGER = 2;

/**
 * Plays parts of a build once more, each by itself, and puts what they say then into `results`.
 * @param unsure Parts that failed only because no press changed the game. A part that then passes is taken out.
 */
export async function playAgain(
  results: InputResult[],
  unsure: Set<string>,
  play: (item: InputCase, times: number) => Promise<InputResult>,
  tell: (result: InputResult, started: number) => void,
): Promise<void> {
  const part = (id: string) => INPUT_CASES.find((one) => one.id === id);
  /* A part without a result gets twice the time: the others have passed or failed. */
  for (const [index, { id, verdict, reason }] of results.entries()) {
    const item = part(id);
    if (!item || verdict !== 'inconclusive') continue;
    const started = Date.now();
    const result = await play(item, LONGER);
    if (result.verdict === 'inconclusive') result.reason += `; before: ${reason}`;
    results[index] = result;
    tell(result, started);
  }
  /* One part that fails twice fails the game, so the others need no second play. */
  for (const [index, { id, reason }] of results.entries()) {
    if (results.some((one) => one.verdict === 'fail' && !unsure.has(one.id))) break;
    const item = part(id);
    if (!item || !unsure.has(id)) continue;
    const started = Date.now();
    const result = await play(item, 1);
    if (result.verdict !== 'fail') {
      result.verdict = 'inconclusive';
      result.reason = `failed, and not when played again: ${reason}; again: ${result.reason}`;
    }
    unsure.delete(id);
    results[index] = result;
    tell(result, started);
  }
}

/** Marks the parts that did not pass and are not played again: with one of them the build can't pass any more. */
export function markFinal(
  results: readonly InputResult[],
  unsure: ReadonlySet<string>,
  replayed: ReadonlySet<string>,
): (InputResult & { final?: true })[] {
  return results.map((result) => {
    const { id, verdict } = result;
    const final = !unsure.has(id) && (verdict === 'fail' || (verdict === 'inconclusive' && replayed.has(id)));
    return final ? { ...result, final } : result;
  });
}
