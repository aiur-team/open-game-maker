import type { StoreApi } from 'zustand/vanilla';

import type { ChangeHistory, StepMark } from '../chat-change/apply';
import { sceneWork, watchSceneWork } from '../scenes/scene-work';
import type { EditorSessionState } from '../session';

/** What the top bar's Undo takes back now: the steps of scene `steps`, or else those of the design. */
type Live = { current: { steps?: string; undo(): void } };

export function changeHistory(store: StoreApi<EditorSessionState>, gameId: string, live: Live): ChangeHistory {
  const past = () => {
    const { steps } = live.current;
    return steps === undefined ? undefined : sceneWork(gameId, steps).drawing?.history.past;
  };
  const ofDesign = (): StepMark => {
    const { steps: line = [] } = store.getState();
    return { id: line.at(-1), line };
  };
  const mark = (): StepMark => {
    const line = past();
    /* Each step makes a new list, and a save keeps the one there is. */
    return line ? { id: line, line } : ofDesign();
  };
  return {
    mark,
    async settled() {
      if (past()) return mark();
      let settled: StepMark | undefined;
      await store.getState().edit?.(() => {
        settled = ofDesign();
        return undefined;
      });
      return settled;
    },
    undo: () => live.current.undo(),
    subscribe(listener) {
      const stops = [store.subscribe(listener), watchSceneWork(listener)];
      return () => stops.forEach((stop) => stop());
    },
  };
}
