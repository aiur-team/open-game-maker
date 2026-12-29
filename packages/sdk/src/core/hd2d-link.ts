import type { HostToGame } from '@ogm/contracts/bridge';

import type { SendEnvelope } from './host-api.js';

/** What the running HD-2D renders: its scene document and the biome and weather it renders in. */
export interface Hd2dState {
  doc: unknown;
  /** The id its light is saved under, and the game's own document. Only of a scene with an id. */
  id?: string;
  base?: unknown;
  biome?: string;
  weather?: string;
}

/**
 * A running HD-2D as the editor reaches it over the bridge (`hd2d.scene`, `hd2d.apply`). `createHd2d` links itself,
 * so a game that uses the facade is editable live with no code of its own.
 */
export interface Hd2dLink {
  state(): Hd2dState;
  /** Re-renders from an edited document (throws on an invalid one); `weather` previews it in that weather. */
  apply(doc: unknown, weather?: string): void;
}

let linked: Hd2dLink | undefined;
const watchers = new Set<() => void>();
const notify = () => {
  for (const watcher of watchers) watcher();
};

/** The newest link wins: a scene that starts before the last one shut down takes over the editor at once. */
export function linkHd2d(link: Hd2dLink): { changed(): void; unlink(): void } {
  linked = link;
  notify();
  return {
    changed() {
      if (linked === link) notify();
    },
    unlink() {
      if (linked !== link) return;
      linked = undefined;
      notify();
    },
  };
}

export function linkedHd2d(): Hd2dLink | undefined {
  return linked;
}

/** Calls `watcher` whenever the linked HD-2D, its document or its weather changes. */
export function watchHd2d(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}

/**
 * Tells the editor's HD-2D tool what the scene renders, now and after each change. A slider drag changes it many times
 * a frame: one report each.
 */
export function reportHd2d(send: SendEnvelope, isCurrent: () => boolean): () => void {
  let waits = false;
  const report = () => {
    if (waits) return;
    waits = true;
    queueMicrotask(() => {
      waits = false;
      if (isCurrent()) send('hd2d.scene', linkedHd2d()?.state() ?? { doc: null });
    });
  };
  const stop = watchHd2d(report);
  if (linkedHd2d()) report();
  return stop;
}

/** Answers `hd2d.apply`. */
export function applyHd2d({ id, payload }: Extract<HostToGame, { t: 'hd2d.apply' }>, send: SendEnvelope): void {
  const link = linkedHd2d();
  if (!link) {
    send('error', { code: 'unsupported', message: 'this scene has no HD-2D' }, id);
    return;
  }
  try {
    link.apply(payload.doc, payload.weather);
  } catch (error) {
    /* The scene keeps the document it had: an editor slip, not a broken game. */
    send('error', { code: 'hd2d_rejected', message: String(error) }, id);
  }
}
