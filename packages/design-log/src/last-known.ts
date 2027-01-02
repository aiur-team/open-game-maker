import { isDeepStrictEqual } from 'node:util';

import type { DesignDoc } from '@ogm/contracts';

import { isWhole } from './merge.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Designs that two games know of each other: the last ones, and what one had before it gave anything to the other. */
export type KnownDesigns = { last: readonly DesignDoc[]; own: readonly DesignDoc[] };

/** A value like neither of two that differ, so that a merge by it asks which one counts. */
function neither(theirs: unknown, here: unknown): unknown {
  if (theirs !== undefined && here !== undefined) return undefined;
  const present = theirs ?? here;
  if (!isRecord(present)) return present === null ? false : null;
  const dropped = Object.keys(present).find((key) => key !== 'prefab');
  return Object.fromEntries(Object.entries(present).filter(([key]) => key !== dropped));
}

/**
 * The one design to merge `offered` into `target` by, where two games know several of each other. What one of the last
 * ones has is no news. Otherwise `target` counts as unchanged only when all of them, and its `own`, have its value.
 */
export function lastKnown({ last, own }: KnownDesigns, offered: DesignDoc, target: DesignDoc): DesignDoc {
  const all = [...last, ...own];
  const is = (one: unknown) => (other: unknown) => isDeepStrictEqual(one, other);
  const pick = (path: string[], values: unknown[], theirs: unknown, here: unknown): unknown => {
    if (values.every(is(values[0]))) return values[0];
    if (values.slice(0, last.length).some(is(theirs))) return theirs;
    if (!values.every(isRecord) || !isRecord(theirs) || !isRecord(here) || isWhole(path)) {
      const other = values.find((value) => !is(here)(value) && !is(theirs)(value));
      return other === undefined && !is(here)(theirs) ? neither(theirs, here) : other;
    }
    const keys = new Set([...values, theirs, here].flatMap((value) => Object.keys(value as object)));
    return Object.fromEntries(
      [...keys].flatMap((key) => {
        const of = (value: unknown) => (Object.hasOwn(value as object, key) ? (value as never)[key] : undefined);
        const picked = pick([...path, key], values.map(of), of(theirs), of(here));
        return picked === undefined ? [] : [[key, picked]];
      }),
    );
  };
  const section = (name: 'globals' | 'entities') =>
    pick(
      [name],
      all.map((doc) => doc[name]),
      offered[name],
      target[name],
    );
  return { ...all[0]!, globals: section('globals'), entities: section('entities') } as DesignDoc;
}
