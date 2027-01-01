import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/** Raise the number when a kept value changes shape: the app can reload onto a new build with the wizard open. */
const KEY = 'ogm.newGame.1';
/** A wizard closed with the app comes back for a week; after that a New Game starts empty. */
const KEPT_FOR = 7 * 24 * 60 * 60 * 1000;

export type WizardMemory = {
  read<T>(name: string): T | undefined;
  write(name: string, value: unknown): void;
  forget(): void;
};

function stored(userId: string): Record<string, unknown> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
      userId?: unknown;
      at?: unknown;
      values?: Record<string, unknown>;
    } | null;
    const recent = typeof saved?.at === 'number' && Date.now() - saved.at < KEPT_FOR;
    return (saved?.userId === userId && recent && saved.values) || {};
  } catch {
    return {};
  }
}

/** The answers leave the device with the account. */
export function forgetNewGame(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // A blocked store has nothing to forget.
  }
}

/** The step a wizard closed with the app was on, if this maker has one to go on with. */
export function keptStep(userId: string): string | undefined {
  const step = stored(userId).step;
  return typeof step === 'string' ? step : undefined;
}

/**
 * The New Game wizard's answers and draft. A refresh, a phone dropping the tab, closing the app, stepping out to another
 * page or a reload onto a new build brings them back (#3257, #3256); "Start over", a made game and signing out forget
 * them. `resume` is false for a visit with nothing kept, which starts empty.
 */
export function wizardMemory(userId: string, resume: boolean): WizardMemory {
  let values = resume ? stored(userId) : {};
  const forget = () => {
    values = {};
    forgetNewGame();
  };
  return {
    read: <T>(name: string) => values[name] as T | undefined,
    write(name, value) {
      values = { ...values, [name]: value };
      try {
        localStorage.setItem(KEY, JSON.stringify({ userId, at: Date.now(), values }));
      } catch {
        // Some answers without the rest would make a different game, so a full store keeps none.
        forgetNewGame();
      }
    },
    forget,
  };
}

/** Outside the wizard's route nothing is kept. */
export const WizardMemoryContext = createContext<WizardMemory>({
  read: () => undefined,
  write: () => undefined,
  forget: () => undefined,
});

/** `useState` for an answer that a refresh brings back; `pack` leaves out what should not be stored. */
export function useKept<T>(
  name: string,
  initial: T | (() => T),
  pack?: (value: T) => T,
): [T, Dispatch<SetStateAction<T>>] {
  const memory = useContext(WizardMemoryContext);
  const kept = memory.read<T>(name);
  const [value, setValue] = useState<T>(kept === undefined ? initial : kept);
  useEffect(() => memory.write(name, pack ? pack(value) : value), [memory, name, pack, value]);
  return [value, setValue];
}
