import { useEffect, useState } from 'react';

import { ContextToken, type ArenaPlacement } from '@ogm/contracts/browser';

import type { ArenaControls } from '../arena';
import type { GameFrameController } from '../frame';

/** How the test fights with one layout went, as far as the game says: a run without a report was neither won nor lost. */
export type PlayRecord = {
  layout: readonly ArenaPlacement[];
  runs: number;
  won: number;
  lost: number;
  /** How often each kind of thing beat the player. */
  lostTo: Record<string, number>;
  /** The longest run, in milliseconds. */
  longest: number;
};

/** A fight takes longer than this. A game that reports faster is not counted. */
const SHORTEST_MS = 1_000;
/** The most kinds that are told apart. */
const MAX_KINDS = 12;

/** The runs with what the arena plays now. Another layout starts anew. */
export function usePlayRecord(
  arena: ArenaControls | undefined,
  frame: GameFrameController | undefined,
): PlayRecord | undefined {
  const [record, setRecord] = useState<PlayRecord>();
  const playing = arena?.playing ?? false;
  const played = arena?.played;
  useEffect(() => {
    if (!playing || !played) return;
    const layout = played();
    let since: number | undefined;
    let reported = 0;
    const change = (next: (record: PlayRecord) => Partial<PlayRecord>) =>
      setRecord((last) => {
        const now = last?.layout === layout ? last : { layout, runs: 0, won: 0, lost: 0, lostTo: {}, longest: 0 };
        return { ...now, ...next(now) };
      });
    const start = () => {
      since = Date.now();
      change(({ runs }) => ({ runs: runs + 1 }));
    };
    const end = () => {
      if (since === undefined) return;
      const lasted = Date.now() - since;
      since = undefined;
      change(({ longest }) => ({ longest: Math.max(longest, lasted) }));
    };
    start();
    const unsubscribe = frame?.onEvent?.((kind, payload) => {
      if (kind !== 'analytics' || !payload || typeof payload !== 'object') return;
      const { name, scope, outcome, marker } = payload as Record<string, unknown>;
      if (scope !== 'arena') return;
      if (name !== 'attempt_start' && name !== 'attempt_end') return;
      if (name === 'attempt_end' && Date.now() - reported < SHORTEST_MS) return;
      /* A game can start the fight again by itself, with or without a word about it. */
      if (since === undefined) start();
      if (name === 'attempt_start') return;
      reported = Date.now();
      end();
      if (outcome === 'complete') change(({ won }) => ({ won: won + 1 }));
      if (outcome !== 'fail') return;
      const by = ContextToken.safeParse(marker).data;
      change(({ lost, lostTo }) => {
        const before = by !== undefined && Object.hasOwn(lostTo, by) ? lostTo[by]! : 0;
        const isTold = by !== undefined && (before > 0 || Object.keys(lostTo).length < MAX_KINDS);
        return { lost: lost + 1, ...(isTold ? { lostTo: { ...lostTo, [by]: before + 1 } } : {}) };
      });
    });
    return () => {
      unsubscribe?.();
      end();
    };
    /* `played` is new on every render; what a run plays is what it started with. */
  }, [playing, frame]);
  return record && record.layout === played?.() ? record : undefined;
}
