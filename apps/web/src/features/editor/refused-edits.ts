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
export function takeBackRefused({ store, enqueue, lastStep, drop }: Session) {
  const saved = new WeakSet<DesignDoc>();
  /** Each refused design, and the one its edit was made on. */
  const refused = new WeakMap<DesignDoc, DesignDoc | undefined>();
  const same = (one: DesignDoc, other: DesignDoc) => canonical(one) === canonical(other);
  /** Shows this design without the refused edits in it that were never saved: only this copy of the design has them. */
  const show = (doc: DesignDoc) => {
    const before = saved.has(doc) ? undefined : refused.get(doc);
    if (before) show(before);
    else store.setState({ doc });
  };
  return (edit: EditorIntent, isSaved = false): DesignRefused => {
    if (isSaved) saved.add(edit.doc);
    return (reason, kept) => {
      if (same(kept, edit.doc)) return;
      /* The game gets each design again once it is saved. */
      const again = refused.has(edit.doc);
      refused.set(edit.doc, edit.beforeDoc);
      void enqueue(async () => {
        const { doc, readOnly } = store.getState();
        if (readOnly || doc !== edit.doc) return;
        if (!again) pushToast(reason);
        if (!saved.has(doc)) show(edit.beforeDoc ?? apply(doc, edit.inverse));
        // An edit made on top of a refused one, before the game had answered, is refused with it.
        for (let step = lastStep(); step && refused.has(step.doc); step = lastStep()) {
          await drop(step);
          // When that could not be saved, the design stays as it is: the next edit is refused with it, and tries again.
          const stays = lastStep() === step;
          if (step.beforeDoc && same(step.beforeDoc, store.getState().doc)) show(stays ? step.doc : step.beforeDoc);
          if (stays) break;
        }
        if (!store.getState().error) store.setState({ error: reason });
      });
    };
  };
}
