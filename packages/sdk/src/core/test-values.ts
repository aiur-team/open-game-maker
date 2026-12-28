import { validateValue, type GameInstance, type GameManifest, type TestValue } from '@ogm/contracts/game';

import { readEditor } from './editor-declarations.js';

export type TestValues = ReturnType<typeof createTestValues>;
type Tested = Pick<GameInstance<never, never>, 'setTest'>;

/**
 * The switches of one test. They never reach the design, and while one is on nothing is saved: a cheated run is not the
 * player's. One set outside the arena leaves no clean moment to go back to, so saves then wait for a reload.
 */
export function createTestValues(manifest: GameManifest) {
  const declared: readonly TestValue[] = readEditor(manifest).test ?? [];
  const defaults = Object.fromEntries(declared.map(({ id, default: value }) => [id, value]));
  const differs = (values: object) => JSON.stringify(values) !== JSON.stringify(defaults);
  let current = defaults;
  let cheated = false;
  return {
    get savesOff(): boolean {
      return cheated || differs(current);
    },
    /** Gives the game the whole set. A value that is missing or does not fit is its default. */
    set(instance: Tested, values: Readonly<Record<string, unknown>>, inArena: boolean): void {
      current = Object.fromEntries(
        declared.map((value) => [
          value.id,
          Object.hasOwn(values, value.id) && validateValue(value, values[value.id]).ok
            ? values[value.id]
            : value.default,
        ]),
      );
      if (!inArena && differs(current)) cheated = true;
      instance.setTest?.(structuredClone(current));
    },
    /** The test is over. If the game fails at it, its cheats may still be on, and saves stay off. */
    end(instance: Tested): void {
      if (!differs(current)) return;
      instance.setTest?.(structuredClone(defaults));
      current = defaults;
    },
  };
}
