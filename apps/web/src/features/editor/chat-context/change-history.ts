import type { StoreApi } from 'zustand/vanilla';

import type { ChangeHistory, StepMark } from '../chat-change/apply';
import { sameSteps, sceneWork, watchSceneWork } from '../scenes/scene-work';
import type { EditorSessionState } from '../session';

/** What the top bar's Undo takes back now: the steps of scene `steps`, or else those of the design. */
type Live = { current: { steps?: string; undo(): void } };

export function changeHistory(store: StoreApi<EditorSessionState>, gameId: string, live: Live): ChangeHistory {
  const past = () => {
    const { steps } = live.current;
    return steps === undefined ? undefined : sceneWork(gameId, steps).drawing?.history.past;
  };
  const ofDesign = (): StepMark => {
    const { line = [] } = store.getState();
    return { id: line.at(-1), line };
  };
  const mark = (): StepMark => {
    const line = past();
    /* Each step makes a new list, and a save keeps what it stands for. */
    return line ? { id: sameSteps(line), line } : ofDesign();
  };
  const settled = async () => {
    if (past()) return mark();
    let now: StepMark | undefined;
    await store.getState().edit?.(() => {
      now = ofDesign();
      return undefined;
    });
    return now;
  };
  return {
    mark,
    settled,
    async undo(id) {
      if ((await settled())?.id !== id) return false;
      live.current.undo();
      if (past()) return mark().id !== id;
      /* Undo refuses where the design was changed elsewhere, and then no step can be taken back or made again. */
      const after = await settled();
      return after !== undefined && after.id !== id && store.getState().canRedo;
    },
    subscribe(listener) {
      const stops = [store.subscribe(listener), watchSceneWork(listener)];
      return () => stops.forEach((stop) => stop());
    },
  };
}
