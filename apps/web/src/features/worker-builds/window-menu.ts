import { createContext } from 'react';
import { create } from 'zustand';

type WindowMenu = {
  /** The studio menu is on this screen, so a task's window can open it over itself. */
  available: boolean;
  /** The task's window that the menu stands over: the way out of it, and how many requests wait elsewhere. */
  over?: { leave(): void; count: number };
};

export const useWindowMenu = create<WindowMenu>()(() => ({ available: false }));

/** Closes a task's window with whatever it was opened from, down to the page. */
export const LeaveWindow = createContext(() => {});

/** What is chosen in the menu leads away from the window under it. */
export function leaveWindow() {
  const { over } = useWindowMenu.getState();
  if (!over) return;
  useWindowMenu.setState({ over: undefined });
  over.leave();
}
