/*
 * Taps and spoken words (#4473). People tap first and speak a second later, or point last: the taps from a little before
 * the first words until the sentence is final belong to it, in order. Only times go in here, never what was tapped.
 */

/** How long before the first words a tap still belongs to the sentence. A guess until it is measured on an iPad. */
export const POINT_BEFORE_MS = 4000;

/** When a spoken sentence was heard: its first words, and its final text. */
export type Heard = { from: number; to: number };

/** Whether a tap at this time is too old for the sentence, belongs to it, or is for the next one. */
export const heardAs = (at: number, { from, to }: Heard) =>
  at < from - POINT_BEFORE_MS ? 'old' : at <= to ? 'said' : 'later';

/** The ones of these taps that were said with the sentence, or that wait for the next. */
export const heardOnly = <T extends { at?: number }>(taps: readonly T[], heard: Heard, as: 'said' | 'later') =>
  taps.filter(({ at = 0 }) => heardAs(at, heard) === as);
