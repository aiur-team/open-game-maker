import type { Look, LookGroup, LookKind, Looks } from '@ogm/contracts/looks';

/** Who a figure is: its kind, its group, or the pack asset it is drawn from. */
export interface LookWho {
  kind?: string;
  group?: LookGroup;
  asset?: string;
  /** This one figure's own colour, a placed thing's `tint`: it wins over its kind's and its group's. */
  tint?: string;
}

/** The colours the creator chose for the game's figures. */
export interface RuntimeLooks {
  /** The look of a figure now. A kind's own look wins over its group's. */
  of(who: LookWho): Look;
  /** Every colour in use now. */
  tints(): ReadonlySet<string>;
  onChange(listener: () => void): () => void;
}

export interface LooksStore extends RuntimeLooks {
  set(looks: Looks): void;
}

export function createLooks(kinds: readonly LookKind[] = []): LooksStore {
  const listeners = new Set<() => void>();
  let looks: Looks = {};
  let tints: ReadonlySet<string> = new Set();
  return {
    of({ kind: id, group, asset, tint }) {
      const kind = kinds.find((each) => (id === undefined ? asset && each.assets?.includes(asset) : each.id === id));
      const own = looks[`kind:${id ?? kind?.id}`];
      const shared = looks[`group:${group ?? kind?.group}` as `group:${LookGroup}`];
      return { ...shared, ...own, ...(tint && { tint }) };
    },
    tints: () => tints,
    set(next) {
      if (JSON.stringify(next) === JSON.stringify(looks)) return;
      looks = next;
      tints = new Set(Object.values(next).flatMap((look) => look?.tint ?? []));
      for (const listener of [...listeners]) listener();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
