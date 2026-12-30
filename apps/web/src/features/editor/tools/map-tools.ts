import { useLayoutEffect, useRef } from 'react';

import type { PagePoint } from '../canvas-view';
import type { MapPointer } from '../map/MapCanvas';
import { pagePoint, useOpenMap, type MapPresses } from '../map/open-map';
import type { Inset } from '../map/opening-view';
import { useEditorShell, type EditorSize } from '../shell';
import { crowded, DRAG_PX, followed, useCrowded, useStopped, type By, type Drag, type Press } from './press';

/** A cell is wide enough for a finger, and at most as wide as V2SceneCrypt draws it. */
const cell = [44, 96] as const;
/** What the editor's bars, its panel at its usual size and the map's own buttons cover, from the boards. */
const INSET: Record<EditorSize, Inset> = {
  portrait: { top: 188, bottom: 390, cell },
  landscape: { top: 116, bottom: 62, left: 62, right: 316, cell },
  desktop: { top: 126, bottom: 72, left: 72, right: 416, cell },
};
/** Behind the phone's tall panel, where V2ScenePool and V2SceneSettings have the scene: high, and not drawn smaller. */
const TALL: Inset = { top: 92, bottom: 512, left: 32, right: -2, cell };

/** Gives the tools the presses on the open map. Two fingers move and zoom it as ever, and one where nothing is dragged. */
export function useMapTools(active: boolean, begin: (at: PagePoint, by?: By, adds?: boolean) => Press): void {
  const { category, folded, gameId, settings, size, subcategory } = useEditorShell();
  const scene = useOpenMap(({ map }) => map?.scene);
  const latest = useRef(begin);
  latest.current = begin;
  const going = useRef<Drag>(undefined);
  const stop = () => {
    const press = going.current;
    going.current = undefined;
    press?.cancel();
  };
  useStopped(going, stop);
  useCrowded(stop);
  const isTall = size === 'portrait' && !folded && (settings !== undefined || subcategory?.kind === 'scenes');
  const tall = useRef(isTall);
  tall.current = isTall;
  /* A category's settings, and one without a canvas, change the game and not the scene. */
  const undoes = category?.canvas !== undefined && settings !== 'category';
  useLayoutEffect(() => {
    if (!active) return;
    const onPage = ({ point }: MapPointer) => pagePoint(useOpenMap.getState().map!, point);
    const presses: MapPresses = {
      onPress(at) {
        /* A second finger, also one that is on a handle: only the map moves. */
        if (at.by === 'finger' && crowded()) return 'pan';
        const press = latest.current(onPage(at), at.by, at.adds);
        if (!press.drag && !press.tap) return 'pan';
        going.current = followed(press, onPage(at), DRAG_PX.touch);
        return press.drag ? 'drag' : 'tap';
      },
      onDrag: (at) => going.current?.move(onPage(at)),
      onRelease(at) {
        const press = going.current;
        going.current = undefined;
        press?.end(onPage(at));
      },
      onCancel: stop,
      onHover: () => {},
    };
    /* The panel that is open when the scene opens says where it opens. Another panel after that does not move it. An
       empty scene has nothing to hide, and its first piece comes from the low panel of cards. */
    const of = [gameId, scene, size].join();
    const { map, opening: before } = useOpenMap.getState();
    const isHigh = tall.current && map!.drawn().pieces.length > 0;
    const opening = before?.of === of ? before : { of, inset: isHigh ? TALL : INSET[size] };
    useOpenMap.setState({ opening, tools: { presses, inset: opening.inset, undoes } });
  }, [active, gameId, scene, size, undoes]);
  useLayoutEffect(() => (active ? () => useOpenMap.setState({ tools: undefined }) : undefined), [active]);
}
