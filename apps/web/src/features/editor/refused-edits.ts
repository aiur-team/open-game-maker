import type { DesignDoc } from '@ogm/contracts/browser';
import { apply, canonical } from '@ogm/design-log/browser';
import type { StoreApi } from 'zustand/vanilla';

import { pushToast } from '../../lib/notify/slice';
import type { DesignRefused } from './frame-designs';
import type { EditorSessionState } from './session';
import type { EditorIntent } from './transactions';

type Session = {
  store: StoreApi<EditorSessionState>;
  /** Runs after the saves already in line. */
  enqueue(work: () => Promise<void>): Promise<void>;
  lastStep(): EditorIntent | undefined;
  /** Undo without a Redo. */
  drop(step: EditorIntent): Promise<void>;
};

/**
 * What each edit tells the game to do if it refuses it. The saved design would be refused again on every load, so the
 * edit leaves it, and leaves Undo. Only steps the game itself refused go: one that is just busy may refuse any design.
 */
export function takeBackRefused({ store, enqueue, lastStep, drop }: Session): (edit: EditorIntent) => DesignRefused {
  /** Each refused design, and the one its edit was made on. */
  const refused = new WeakMap<DesignDoc, DesignDoc | undefined>();
  /**
   * Shows this design, less the refused edits on top of it that could not be saved either. They are no steps: only this
   * copy of the design has them.
   */
  const show = (doc: DesignDoc) => {
    const before = doc === lastStep()?.doc ? undefined : refused.get(doc);
    if (before) show(before);
    else store.setState({ doc });
  };
  return (edit) => (reason, kept) => {
    if (canonical(kept) === canonical(edit.doc)) return;
    refused.set(edit.doc, edit.beforeDoc);
    void enqueue(async () => {
      const { doc, readOnly, saved, ephemeral } = store.getState();
      if (readOnly || doc !== edit.doc) return;
      pushToast(reason);
      if (saved === 'not-saved' && !ephemeral && lastStep()?.doc !== doc)
        show(edit.beforeDoc ?? apply(doc, edit.inverse));
      // An edit made on top of a refused one, before the game had answered, is refused with it.
      for (let step = lastStep(); step && refused.delete(step.doc); step = lastStep()) {
        await drop(step);
        if (step.beforeDoc && canonical(step.beforeDoc) === canonical(store.getState().doc)) show(step.beforeDoc);
      }
      if (!store.getState().error) store.setState({ error: reason });
    });
  };
}
