import { isDeepStrictEqual } from 'node:util';

import type { DesignDoc } from '@ogm/contracts';

import { isWhole } from './merge.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The one design to merge `offered` into `target` by, where two games know several of each other. A value that one of
 * them has already is no news. Otherwise `target` counts as unchanged only when all of them have its value.
 */
export function lastKnown(known: readonly DesignDoc[], offered: DesignDoc, target: DesignDoc): DesignDoc {
  const pick = (path: string[], values: unknown[], theirs: unknown, here: unknown): unknown => {
    const has = (one: unknown) => values.find((value) => isDeepStrictEqual(value, one));
    if (values.every((value) => isDeepStrictEqual(value, values[0]))) return values[0];
    if (values.some((value) => isDeepStrictEqual(value, theirs))) return has(theirs);
    if (!values.every(isRecord) || !isRecord(theirs) || !isRecord(here) || isWhole(path))
      return values.find((value) => !isDeepStrictEqual(value, here));
    const keys = new Set(values.flatMap((value) => Object.keys(value)));
    return Object.fromEntries(
      [...keys].flatMap((key) => {
        const of = (value: Record<string, unknown>) => (Object.hasOwn(value, key) ? value[key] : undefined);
        const picked = pick([...path, key], values.map(of), of(theirs), of(here));
        return picked === undefined ? [] : [[key, picked]];
      }),
    );
  };
  const section = (name: 'globals' | 'entities') =>
    pick(
      [name],
      known.map((doc) => doc[name]),
      offered[name],
      target[name],
    );
  return { ...known[0]!, globals: section('globals'), entities: section('entities') } as DesignDoc;
}
