import { useEffect, useRef, useState } from 'react';

import type { GameManifest } from '@ogm/contracts/browser';

import type { GameFrameController } from '../../features/editor/frame';

type Options = NonNullable<GameManifest['gameOptions']>;
type Values = Record<string, boolean | string | number>;

/**
 * The options the player set, and only those. A manifest default is not a choice: sent to the game it would overwrite
 * the game's own saved pick on every load (#4491), so an unset option is left out and the game keeps its own value.
 */
export const gameOptionsKey = (gameId: string) => `ogm.game-options.v2.${gameId}`;

/** Whether a value is one this declared option can take. */
function validGameOption(option: Options[number], value: unknown): value is boolean | string | number {
  return option.kind === 'toggle'
    ? typeof value === 'boolean'
    : option.kind === 'choice'
      ? typeof value === 'string' && option.choices.some((choice) => choice.value === value)
      : typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= option.min &&
        value <= option.max &&
        Math.abs((value - option.min) / option.step - Math.round((value - option.min) / option.step)) < 1e-9;
}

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
      return validGameOption(option, value) && !(legacy && value === option.default) ? [[option.id, value]] : [];
    }),
  );
}

/** What the options pages show: the player's values, else what the game's save holds, else the manifest defaults. */
export function shownGameOptions(options: Options, chosen: Values, saved: Values = {}): Values {
  return { ...Object.fromEntries(options.map((option) => [option.id, option.default])), ...saved, ...chosen };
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
 * A pick the game reports (`gameOption` event) replaces the stored one: the player's latest pick wins (#4500).
 * What it reports of its save (`gameOptionSaved`) is only shown: the game holds it already (issue 4514).
 */
export function usePlayerGameOptions(gameId: string, options: Options | undefined, frame: GameFrameController) {
  const [chosen, setChosen] = useState<Values>(() => loadGameOptions(gameId, options ?? []));
  useEffect(() => setChosen(loadGameOptions(gameId, options ?? [])), [gameId, options]);
  const [saved, setSaved] = useState<Values>({});
  const latest = useRef(chosen);
  latest.current = chosen;
  useEffect(() => setSaved({}), [frame, gameId]);
  useEffect(
    () =>
      frame.onEvent((kind, payload) => {
        const fromSave = kind === 'gameOptionSaved';
        if (!(fromSave || kind === 'gameOption') || typeof payload !== 'object' || payload === null) return;
        const { id, value } = payload as { id?: unknown; value?: unknown };
        const option = options?.find((each) => each.id === id);
        if (!option || !validGameOption(option, value)) return;
        if (fromSave) return setSaved((held) => ({ ...held, [option.id]: value }));
        /* A pick already held is not sent back: a game that reports what the host just sent stops there. */
        if (latest.current[option.id] === value) return;
        const next = { ...latest.current, [option.id]: value };
        latest.current = next;
        storeGamePreference(gameOptionsKey(gameId), next);
        setChosen(next);
      }),
    [frame, gameId, options],
  );
  const shown = shownGameOptions(options ?? [], chosen, saved);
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
