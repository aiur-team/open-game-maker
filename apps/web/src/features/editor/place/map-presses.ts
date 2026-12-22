import { useEffect, useRef } from 'react';

import type { MapPointer } from '../map/MapCanvas';
import { pagePoint, useOpenMap } from '../map/open-map';
import { useEditorShell } from '../shell';
import type { Drag } from '../tools/press';
import { aimAt } from './placing';
import type { PlaceTarget } from './target';

/** The open map pans and zooms as ever; a card in hand has the presses that its own tools would take. */
export function useMapPresses(target: PlaceTarget | undefined, active: boolean): void {
  const { dragging, tool } = useEditorShell();
  const latest = useRef({ target, busy: false });
  latest.current = { target, busy: dragging || tool === 'hand' };
  useEffect(() => {
    if (!active) return;
    let stroke: Drag | undefined;
    const onPage = ({ point }: MapPointer) => pagePoint(useOpenMap.getState().map!, point);
    const aim = (at?: MapPointer) => aimAt(at && onPage(at));
    useOpenMap.setState({
      hand: {
        putDown: () => latest.current.target?.putDown(),
        presses: {
          onPress(at) {
            const { target, busy } = latest.current;
            if (busy) return 'pan';
            stroke = target?.brush?.(onPage(at));
            if (!stroke) return 'tap';
            aim(at);
            return 'drag';
          },
          onDrag(at) {
            aim(at);
            stroke?.move(onPage(at));
          },
          onRelease(at) {
            if (stroke) stroke.end(onPage(at));
            else void latest.current.target?.land(onPage(at));
            stroke = undefined;
          },
          onCancel() {
            stroke?.cancel();
            stroke = undefined;
          },
          onHover: aim,
        },
      },
    });
    return () => useOpenMap.setState({ hand: undefined });
  }, [active]);
}
