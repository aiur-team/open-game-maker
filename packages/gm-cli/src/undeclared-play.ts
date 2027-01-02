import { readFileSync } from 'node:fs';

/** A game's worker has no checkout of core, so this is an address. */
const HOW =
  'https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/input-check.md#say-how-the-game-starts';

/**
 * Says what a built manifest leaves out of how the game starts and is controlled. It stops nothing here: the app refuses
 * such a build only when it plays it, a quarter of an hour later, and a preview is never played (#5348).
 */
export async function tellUndeclaredPlay(manifestPath: string, tell: (line: string) => void): Promise<void> {
  const { planInputCheck } = await import('@ogm/gm-verify');
  const { problems } = planInputCheck(JSON.parse(readFileSync(manifestPath, 'utf8')) as object);
  if (!problems.length) return;
  tell('players will not get this build: its manifest does not say how it is started and played. Add what is missing:');
  for (const problem of problems) tell(`  ${problem}`);
  tell(`  how: ${HOW}`);
}
