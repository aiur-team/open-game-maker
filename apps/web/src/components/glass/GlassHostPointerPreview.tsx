import { TouchOverlay } from '@gm/host';
import { useEffect, useRef } from 'react';

import { GlassPane } from './Glass';
import './glass-host-pointer-preview.css';

/** Catalogue example of the production host cursor and touch controls. */
export function GlassHostPointerPreview({ pc = false }: { pc?: boolean }) {
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!layer.current) return;
    const overlay = new TouchOverlay({
      layer: layer.current,
      inputs: {
        actions: {
          cursor: 'stick',
          click: 'button',
          secondary: 'button',
          drag: 'button',
          zoom: 'axis',
          ...(pc ? { move: 'stick', look: 'stick' } : {}),
        },
        controls: {
          gameplay: {
            layout: 'tap',
            kind: 'pointer',
            buttons: [],
            pointer: { position: 'cursor', primary: 'click', secondary: 'secondary', drag: 'drag', zoom: 'zoom' },
            ...(pc ? { pc: { walk: 'move', look: 'look' } } : {}),
          },
        },
      },
      playerIndex: 0,
      touch: 'tap',
      coarsePointer: () => !pc,
      onFrame: () => undefined,
    });
    return () => overlay.dispose();
  }, [pc]);

  return (
    <GlassPane className={pc ? 'ogm-host-pointer-preview ogm-host-pointer-preview-pc' : 'ogm-host-pointer-preview'}>
      <div ref={layer} />
    </GlassPane>
  );
}
