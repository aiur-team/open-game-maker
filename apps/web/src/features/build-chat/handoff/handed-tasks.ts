import { create } from 'zustand';

/** A request of the chat that became its own task. */
export type HandedTask = { id: string; title: string; detail: string; lookKey: string; open?(): void };

/**
 * The tasks handed from the chat to the menu since the editor was opened, while they are in flight. `arrivals` counts
 * the cards that reached the menu, so the menu button can answer each one, and `latest` names the last of them.
 */
export const useHandedTasks = create<{ tasks: readonly HandedTask[]; arrivals: number; latest: string }>(() => ({
  ...{ tasks: [], arrivals: 0, latest: '' },
}));
