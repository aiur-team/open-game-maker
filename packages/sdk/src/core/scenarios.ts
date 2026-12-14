import { SCENARIO_NAME, type GameModule, type SaveData } from '@ogm/contracts/game';

/** The scenario a boot starts in: its name, its seed and the state the game mounts with. */
export type ScenarioBoot<S> = { name: string; seed: number; save: SaveData<S> };

/** The seed a scenario runs with when the link names none, so the same link always plays the same slice. */
export function scenarioSeed(name: string): number {
  let hash = 0x811c9dc5;
  for (const char of name) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return hash >>> 0;
}

/** The most scenarios a ready manifest lists (`gameManifestSchema.scenarios`). */
const MAX_LISTED = 64;

/**
 * The scenario names a build reports in its ready manifest. A name the host would reject is left out and logged as an
 * error, or the whole ready message fails validation and the game never connects. Names past the cap are left out of
 * the list with a warning only: they still play by link (`startScenario`), so they are not a fault in the build.
 */
export function declaredScenarios<D, S>(module: GameModule<D, S>): string[] {
  const names = Object.keys(module.scenarios ?? {});
  const valid = names.filter((name) => SCENARIO_NAME.test(name));
  const invalid = names.filter((name) => !SCENARIO_NAME.test(name));
  const unlisted = valid.slice(MAX_LISTED);
  if (invalid.length)
    console.error(`scenarios not listed (names are lowercase a-z0-9_-, one optional '/'): ${invalid.join(', ')}`);
  if (unlisted.length)
    console.warn(`scenarios past the first ${MAX_LISTED} not listed (they still play by link): ${unlisted.join(', ')}`);
  return valid.slice(0, MAX_LISTED);
}

/**
 * The declared scenario `?scenario=` names, or undefined. A name the game does not declare is left to the game, which
 * may still read its own query (games written before `GameModule.scenarios`).
 */
export function startScenario<D, S>(module: GameModule<D, S>, search: string): ScenarioBoot<S> | undefined {
  const query = new URLSearchParams(search);
  const name = query.get('scenario') ?? '';
  const declared = module.scenarios;
  if (!declared || !SCENARIO_NAME.test(name) || !Object.hasOwn(declared, name)) return undefined;
  const raw = query.get('seed') ?? '';
  const seed = /^\d{1,10}$/u.test(raw) && Number(raw) <= 0xffffffff ? Number(raw) : scenarioSeed(name);
  return { name, seed, save: declared[name]!({ name, seed }) };
}
