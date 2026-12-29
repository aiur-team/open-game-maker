import { useEffect } from 'react';

import { pushToast } from '../../../lib/notify/slice';
import { framePoint, useCanvasView, type PagePoint } from '../canvas-view';
import { mapPoint, useOpenMap } from '../map/open-map';
import { useSceneTry } from '../scenes/scene-try';
import type { EditorShell } from '../shell';

const setPicking = (picking: boolean) => useCanvasView.setState({ picking });

/** "Play from here": pressed, the next tap on the canvas is where the player starts. */
export type PlayFrom = { picking: boolean; busy: boolean; toggle(): void; at(point: PagePoint): void };

/**
 * Plays from a spot the creator taps (issue 4454), in the running level or in a run that holds the open map scene. Edit
 * offers it while nothing is selected, and only in a build that can put its player somewhere.
 */
export function usePlayFrom(shell: EditorShell): PlayFrom | undefined {
  const { category, editor, play, playing, scene, tool } = shell;
  const { arena, bar, compareRoot, frame, session } = editor;
  const picking = useCanvasView((view) => view.picking === true);
  const starting = useCanvasView((view) => view.starting === true);
  const map = useOpenMap((open) => open.map);
  const pieces = useOpenMap((open) => open.selection.length);
  const sceneTry = useSceneTry(shell, scene);
  const canStart = map
    ? sceneTry && frame?.supports?.('scene.from')
    : category?.canvas === 'level' && !arena?.active && frame?.supports?.('from');
  const isOffered = Boolean(canStart) && tool === 'edit' && !playing && !bar.disabled;
  if (!isOffered || (map ? pieces : session.selection.length)) return undefined;

  /** Why the game does not start there, and nothing once it does. */
  const start = async (point: PagePoint): Promise<string | undefined> => {
    if (map) {
      const { doc } = sceneTry!;
      const cell = doc && map.pack.cellAt(doc, mapPoint(map.canvas, map.view, point));
      if (!cell) return 'There is no ground there';
      return sceneTry!.start({ x: cell.x, y: cell.y });
    }
    const spot = framePoint(compareRoot, point);
    if (!spot) return 'There is no ground there';
    const answer = await frame?.startAt?.(spot);
    return answer?.ok ? undefined : (answer?.reason ?? 'The game did not answer');
  };
  return {
    picking,
    busy: starting,
    toggle: () => setPicking(!picking),
    at(point) {
      if (useCanvasView.getState().starting) return;
      useCanvasView.setState({ starting: true });
      /* The picture goes back for the play, and the map closes. Edit shows both as they are now. */
      const { x, y, zoom } = useCanvasView.getState();
      void start(point)
        .catch(() => 'The game did not answer')
        .then((refused) => {
          useCanvasView.setState({ starting: false });
          /* It was stopped while the game answered. */
          if (!useCanvasView.getState().picking) return;
          if (refused !== undefined) return void pushToast(refused);
          setPicking(false);
          if (map) useOpenMap.setState({ back: { fit: map.fit, view: map.view } });
          else useCanvasView.setState({ back: { x, y, zoom } });
          play();
        });
    },
  };
}

/** Escape, another tool, a thing that is selected and Play end it. */
export function usePlayFromEnds(from: PlayFrom | undefined): void {
  const picking = from?.picking === true;
  const isOffered = from !== undefined;
  useEffect(() => {
    if (!isOffered) setPicking(false);
  }, [isOffered]);
  useEffect(() => {
    if (!picking) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setPicking(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [picking]);
  useEffect(
    () => () => {
      useCanvasView.setState({ picking: false, starting: false, back: undefined });
      useOpenMap.setState({ back: undefined });
    },
    [],
  );
}
