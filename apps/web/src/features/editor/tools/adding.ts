import { useEffect } from 'react';

import { useCanvasView } from '../canvas-view';
import { useEditorShell } from '../shell';

export const setAdding = (adding: boolean) => useCanvasView.setState({ adding });

/** Select was pressed twice: each tap adds a thing or takes it away. */
export function useAdding(): boolean {
  const { tool } = useEditorShell();
  return useCanvasView((view) => view.adding === true) && tool === 'select';
}

/** Escape, a card in hand, another category and Play end it. What is selected stays so. */
export function useAddingEnds(hasCard: boolean): void {
  const adding = useAdding();
  useEffect(() => {
    if (hasCard) setAdding(false);
  }, [hasCard]);
  useEffect(() => {
    if (!adding) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setAdding(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [adding]);
  useEffect(() => () => setAdding(false), []);
}
