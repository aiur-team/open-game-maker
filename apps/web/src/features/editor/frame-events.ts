import type { GameFrame } from '@gm/host';

import type { GameFrameController } from './frame';

/**
 * The game's events. A game says once, as it starts, which shared options its save holds (`gameOptionSaved`), and the
 * menu that shows them may mount later or again: whoever listens is told those first. The frame's own disposal ends it.
 */
export function gameEvents(frame: Pick<GameFrame, 'on'>): GameFrameController['onEvent'] {
  const saved = new Map<string, unknown>();
  frame.on('event', ({ kind, payload }) => {
    const id = kind === 'gameOptionSaved' ? (payload as { id?: unknown } | null)?.id : undefined;
    if (typeof id === 'string' && (saved.has(id) || saved.size < 64)) saved.set(id, payload);
  });
  return (callback) => {
    for (const payload of saved.values()) callback('gameOptionSaved', payload);
    return frame.on('event', ({ kind, payload }) => callback(kind, payload));
  };
}
