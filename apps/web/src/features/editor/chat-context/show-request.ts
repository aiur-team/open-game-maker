import { create } from 'zustand';

import type { OfferedShow, Settable } from '@ogm/contracts/browser';

/** How the open editor shows what a reply of its chat points at (#4461). It only does so when somebody presses. */
export type Shower = {
  /** Whether it is still there. */
  has(shown: OfferedShow): boolean;
  show(shown: OfferedShow): void;
};

const showers = create<Record<string, Shower | undefined>>()(() => ({}));
/** The open editor of a chat, until the returned function is called. */
export function offerShower(key: string, shower: Shower): () => void {
  showers.setState({ [key]: shower });
  return () => {
    if (showers.getState()[key] === shower) showers.setState({ [key]: undefined });
  };
}
export const useShower = (key = ''): Shower | undefined => showers((state) => state[key]);

type Suggested = Readonly<Record<string, Settable>>;
const suggestions = create<{ values: Suggested }>()(() => ({ values: {} }));
/** What the chat's latest answer would set, for the settings in view. Until the returned function is called. */
export function suggest(values: Suggested): () => void {
  suggestions.setState({ values });
  return () => {
    if (suggestions.getState().values === values) suggestions.setState({ values: {} });
  };
}
/** The value the chat suggests for a setting. Nothing once it has that value. */
export function useSuggested(control: string, now: unknown): Settable | undefined {
  const value = suggestions(({ values }) => values[control]);
  return value === now ? undefined : value;
}

/** As long as the three pulses of the drawing. */
const PULSES_MS = 3_000;
/** A scene that opens first takes this long at most. */
const OPENING_MS = 10_000;
type Hailed = { control?: string; ids?: readonly string[] };
/** What a button has just opened. It pulses, a setting also gets the focus, and then it is as any other. */
export const useHailed = create<Hailed & { at: number }>()(() => ({ at: 0 }));
let ending: ReturnType<typeof setTimeout> | undefined;
function endAfter(ms: number) {
  clearTimeout(ending);
  ending = setTimeout(() => useHailed.setState(({ at }) => ({ at }), true), ms);
}
export function hail(what: Hailed): void {
  useHailed.setState({ ...what, at: useHailed.getState().at + 1 }, true);
  endAfter(OPENING_MS);
}
/** It is on the screen: the pulses count from here. */
export const hailSeen = (): void => endAfter(PULSES_MS);
