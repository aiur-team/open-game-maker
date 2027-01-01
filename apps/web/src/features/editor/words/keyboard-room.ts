import { useEffect } from 'react';
import { create } from 'zustand';

/** Less than this is a browser's own bar that came or went. */
const LEAST_PX = 120;

/** The room the device's keyboard takes at the bottom of the page, and how far the browser moved the page up for it. */
export const useKeyboardRoom = create<{ room: number; moved: number }>()(() => ({ room: 0, moved: 0 }));
const NONE = { room: 0, moved: 0 };

/** Measures it while `writing`. The page itself stays as high as it was; only what can be seen of it gets lower. */
export function useMeasuredKeyboard(writing: boolean): void {
  useEffect(() => {
    const view = window.visualViewport;
    if (!writing || !view) return;
    const measure = () => {
      const room = Math.round(window.innerHeight - view.height - view.offsetTop);
      const covered = window.innerHeight - view.height;
      /* Zoomed in with two fingers the page is cut as well, on all sides. */
      const isOpen = view.scale <= 1.01 && covered >= LEAST_PX;
      useKeyboardRoom.setState(isOpen ? { room: Math.max(0, room), moved: Math.round(view.offsetTop) } : NONE);
    };
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
      useKeyboardRoom.setState(NONE);
    };
  }, [writing]);
}
