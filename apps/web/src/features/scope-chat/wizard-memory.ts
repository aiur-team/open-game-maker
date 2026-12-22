import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/** Raise the number when a kept value changes shape: the app can reload onto a new build with the wizard open. */
const KEY = 'ogm.newGame.1';

export type WizardMemory = {
  read<T>(name: string): T | undefined;
  write(name: string, value: unknown): void;
  forget(): void;
};

function stored(userId: string): Record<string, unknown> {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as {
      userId?: unknown;
      values?: Record<string, unknown>;
    } | null;
    return (saved?.userId === userId && saved.values) || {};
  } catch {
    return {};
  }
}

/**
 * The New Game wizard's answers and draft, kept for this tab. A refresh, a phone dropping the tab or a reload onto a new
 * build brings them back (#3257). `resume` is false for a new visit, which starts empty.
 */
export function wizardMemory(userId: string, resume: boolean): WizardMemory {
  let values = resume ? stored(userId) : {};
  const forget = () => {
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // A blocked store has nothing to forget.
    }
  };
  return {
    read: <T>(name: string) => values[name] as T | undefined,
    write(name, value) {
      values = { ...values, [name]: value };
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ userId, values }));
      } catch {
        // Some answers without the rest would make a different game, so a full store keeps none.
        forget();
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
