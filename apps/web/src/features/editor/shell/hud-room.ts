import { useEffect } from 'react';

/** With less room than this between the tools and a tray, the game's HUD stays away while edited. */
const LEAST_WIDTH = 140;
const GAP = 8;
const NAMES = ['--game-hud-top', '--game-hud-right', '--game-hud-left'] as const;

/**
 * Tells the game the room the editor leaves its HUD while edited (Kevin, 2027-01-01, #5174): below the bar, right of
 * the tools and left of a tray at the side. It is set on the picture's container, where the host reads it
 * (packages/host viewport.ts), and follows the tray and the tools as they open and close.
 */
export function useHudRoom(stage: HTMLElement | null | undefined, editing: boolean): void {
  useEffect(() => {
    const frame = stage?.querySelector<HTMLElement>('.game-frame');
    const board = stage?.closest('.edit-workspace')?.querySelector<HTMLElement>('.ogm-board.ev');
    if (!editing || !frame || !board || typeof ResizeObserver === 'undefined') return;
    const sized = new ResizeObserver(() => measure());
    const measure = () => {
      const page = frame.getBoundingClientRect();
      const [bar, tools, tray] = ['.ctop', '.tools', '.rp'].map((part) => board.querySelector(part));
      for (const part of [frame, bar, tools, tray]) if (part) sized.observe(part);
      const edge = (part: Element | null | undefined) => part?.getBoundingClientRect() ?? new DOMRect();
      const top = Math.max(0, edge(bar).bottom + GAP - page.top);
      const right = edge(tray).width ? Math.max(0, page.right - edge(tray).left + GAP) : 0;
      const left = edge(tools).width ? Math.max(0, edge(tools).right + GAP - page.left) : 0;
      const room = page.width - left - right >= LEAST_WIDTH ? [top, right, left] : undefined;
      NAMES.forEach((name, at) => {
        const value = room ? `${Math.round(room[at]!)}px` : '';
        if (frame.style.getPropertyValue(name) !== value) frame.style.setProperty(name, value);
      });
    };
    /* A tray that opens is a new element. */
    const added = new MutationObserver(measure);
    added.observe(board, { childList: true, subtree: true });
    measure();
    return () => {
      sized.disconnect();
      added.disconnect();
      for (const name of NAMES) frame.style.removeProperty(name);
    };
  }, [stage, editing]);
}
