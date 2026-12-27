import { useEffect, useState } from 'react';

import type { GameManifest } from '@ogm/contracts/browser';

type Options = NonNullable<GameManifest['gameOptions']>;
type Values = Record<string, boolean | string | number>;

/**
 * The options the player set, and only those. A manifest default is not a choice: sent to the game it would overwrite
 * the game's own saved pick on every load (#4491), so an unset option is left out and the game keeps its own value.
 */
export const gameOptionsKey = (gameId: string) => `ogm.game-options.v2.${gameId}`;

export function loadGameOptions(gameId: string, options: Options): Values {
  let stored: unknown;
  /* The first key stored every option once any changed, defaults too: from it only a value off the default is a choice. */
  let legacy = false;
  try {
    const current = localStorage.getItem(gameOptionsKey(gameId));
    legacy = current === null;
    stored = JSON.parse(current ?? localStorage.getItem(`ogm.game-options.${gameId}`) ?? '{}');
  } catch {
    stored = {};
  }
  return Object.fromEntries(
    options.flatMap((option) => {
      const value =
        typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>)[option.id] : undefined;
      const valid =
        option.kind === 'toggle'
          ? typeof value === 'boolean'
          : option.kind === 'choice'
            ? typeof value === 'string' && option.choices.some((choice) => choice.value === value)
            : typeof value === 'number' &&
              Number.isFinite(value) &&
              value >= option.min &&
              value <= option.max &&
              Math.abs((value - option.min) / option.step - Math.round((value - option.min) / option.step)) < 1e-9;
      return valid && !(legacy && value === option.default) ? [[option.id, value as boolean | string | number]] : [];
    }),
  );
}

/** What the options pages show: the player's values over the manifest defaults. */
export function shownGameOptions(options: Options, chosen: Values): Values {
  return { ...Object.fromEntries(options.map((option) => [option.id, option.default])), ...chosen };
}

/** The player's values after a page changed `shown` into `next`: only the option that changed becomes a choice. */
export function chooseGameOptions(chosen: Values, shown: Values, next: Values): Values {
  return { ...chosen, ...Object.fromEntries(Object.entries(next).filter(([id, value]) => shown[id] !== value)) };
}

export function storeGamePreference(key: string, value: object | null): void {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    /* Storage is optional. */
  }
}

/**
 * The options the player set go to the game (`chosen`); the pages show them over the defaults (`shown`). `change`
 * takes a page's next values and `confirm` makes the shown values of these ids choices; both store and return them.
 */
export function usePlayerGameOptions(gameId: string, options: Options | undefined) {
  const [chosen, setChosen] = useState<Values>(() => loadGameOptions(gameId, options ?? []));
  useEffect(() => setChosen(loadGameOptions(gameId, options ?? [])), [gameId, options]);
  const shown = shownGameOptions(options ?? [], chosen);
  const keep = (next: Values) => {
    setChosen(next);
    storeGamePreference(gameOptionsKey(gameId), next);
    return next;
  };
  return {
    chosen,
    shown,
    change: (values: Values) => keep(chooseGameOptions(chosen, shown, values)),
    confirm: (ids: readonly string[]) => keep({ ...chosen, ...Object.fromEntries(ids.map((id) => [id, shown[id]!])) }),
  };
}
