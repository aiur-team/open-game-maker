import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

import { refusal } from '../../lib/api/client';
import { endUnfinished, inTurn, saveUnfinished, type UnfinishedCopy } from './unfinished-copy';

/**
 * Raise the number when a kept value changes shape: the app can reload onto a new build with the wizard open, and another
 * device may run another build.
 */
const KEY = 'ogm.newGame.1';
/** A wizard closed with the app comes back for a week; after that a New Game starts empty. */
const KEPT_FOR = 7 * 24 * 60 * 60 * 1000;

/** Picks often come in quick succession, so the server gets them once the maker pauses. */
const SEND_AFTER = 800;

export type WizardMemory = {
  read<T>(name: string): T | undefined;
  write(name: string, value: unknown): void;
  forget(): void;
  /** Sends what the server does not have yet, without waiting for a pause. */
  send(): void;
};

type Kept = {
  userId: string;
  at: number;
  values: Record<string, unknown>;
  /** The server's version these answers go on from; none while the server has never had them. */
  base?: string;
  /** A version on its way: the server may have it although its answer got lost. */
  sent?: string;
  /** Some of these answers are on this device only. */
  unsent?: boolean;
};

function keptHere(userId: string): Kept | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Kept> | null;
    const recent = typeof saved?.at === 'number' && Date.now() - saved.at < KEPT_FOR;
    return saved?.userId === userId && recent && saved.values ? (saved as Kept) : undefined;
  } catch {
    return undefined;
  }
}

function keepHere(kept: Kept): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Some answers without the rest would make a different game, so a full store keeps none.
    forgetNewGame();
  }
}

const stored = (userId: string) => keptHere(userId)?.values ?? {};

/**
 * Brings this device up to the server's copy (`null`: there is none). True when the game went on or ended on another
 * device, so the wizard opens from that copy rather than where this device left it (#5135).
 */
export function takeUnfinished(userId: string, copy: UnfinishedCopy | null): boolean {
  const here = keptHere(userId);
  if (!copy) {
    if (here?.base === undefined) return false;
    forgetNewGame();
    return true;
  }
  const values = copy.picks[KEY] as Record<string, unknown> | undefined;
  // Another build's answers, which this one cannot read.
  if (!values) return false;
  const savedAt = Date.parse(copy.savedAt);
  const sameGame = here && (copy.version === here.base || copy.version === here.sent);
  // A game begun while the server could not be asked: the later of the two is the maker's one unfinished game.
  const begunSince = here && here.base === undefined && here.at > savedAt;
  if (sameGame || begunSince) {
    keepHere({ ...here, base: copy.version, sent: undefined });
    return false;
  }
  keepHere({ userId, at: savedAt, values, base: copy.version });
  return true;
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

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Opening New Game is not yet a game to go on with elsewhere. */
const untouched = ({ step, choices }: Record<string, unknown>) => step === 'genre' && same(choices, {});

/**
 * The New Game wizard's answers and draft. A refresh, a phone dropping the tab, closing the app, stepping out to another
 * page or a reload onto a new build brings them back (#3257, #3256); "Start over", a made game and signing out forget
 * them. `resume` is false for a visit with nothing kept, which starts empty. With `onMoved` the server has a copy for
 * the maker's other devices, and `onMoved` runs when one of those went on with the game or ended it (#5135).
 */
export function wizardMemory(userId: string, resume: boolean, onMoved?: () => void): WizardMemory {
  const kept = resume ? keptHere(userId) : undefined;
  let values = kept?.values ?? {};
  let base = kept?.base;
  let sent = kept?.sent;
  let unsent = !kept || kept.base === undefined || kept.unsent === true;
  let shared = onMoved !== undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const keep = () => keepHere({ userId, at: Date.now(), values, base, sent, unsent });
  // Signing out empties the device, and from then on nothing of this wizard may leave it.
  const toSend = () => shared && unsent && keptHere(userId) && !(base === undefined && untouched(values));

  async function save() {
    if (!toSend()) return;
    const picks = values;
    // After a lost answer the same version goes again, so the server knows its own copy is not another device's.
    const version = (sent ??= crypto.randomUUID());
    keep();
    try {
      await saveUnfinished(userId, { base, version, picks: { [KEY]: picks } });
      base = version;
      sent = undefined;
      unsent = values !== picks;
    } catch (error) {
      if (shared && refusal(error, 'unfinished_game_moved')) {
        shared = false;
        // A game begun here without the server's answer goes on here; the next visit settles which one stays.
        if (base !== undefined) return onMoved?.();
      }
      // Any other failure may pass: the next answer, or leaving the page, sends them again.
    }
    if (keptHere(userId)) keep();
  }
  const send = () => {
    clearTimeout(timer);
    if (toSend()) void inTurn(save);
  };
  return {
    read: <T>(name: string) => values[name] as T | undefined,
    write(name, value) {
      if (!same(values[name], value)) {
        values = { ...values, [name]: value };
        unsent = true;
      }
      keep();
      clearTimeout(timer);
      if (shared) timer = setTimeout(send, SEND_AFTER);
    },
    forget() {
      values = {};
      clearTimeout(timer);
      forgetNewGame();
      if (onMoved) void endUnfinished(userId).catch(() => undefined);
      shared = false;
    },
    send,
  };
}

/** Outside the wizard's route nothing is kept. */
export const WizardMemoryContext = createContext<WizardMemory>({
  read: () => undefined,
  write: () => undefined,
  forget: () => undefined,
  send: () => undefined,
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
