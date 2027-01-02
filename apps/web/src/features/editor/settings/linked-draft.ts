import { createContext, useContext, useLayoutEffect, useMemo, useState } from 'react';

import type { DesignDoc, EditorCommand } from '@ogm/contracts/browser';
import { linkedChanges } from '@ogm/design-log/browser';

import type { ControlContext } from '../control-context';
import { useEditorShell } from '../shell';
import { heldValues, isSame, withValues } from './control-inputs';
import { useDraft } from './use-draft';

type Values = Readonly<Record<string, unknown>>;
/** What each setting that is being changed takes along, by the id of that setting. */
type Taken = Readonly<Record<string, Values>>;
type Drafts = { taken: Taken; setTaken(next: (taken: Taken) => Taken): void };

/** The rows of a list under this show what the one in the hand takes along, before anything is saved. */
export const LinkedDrafts = createContext<Drafts>({ taken: {}, setTaken: () => undefined });
export function useLinkedDrafts(): Drafts {
  const [taken, setTaken] = useState<Taken>({});
  return useMemo(() => ({ taken, setTaken }), [taken]);
}

/** Shows in the other rows of the list what this one takes along, for as long as it does. */
export function useTakenAlong(id: string, values: Values, deps: readonly unknown[]) {
  const { setTaken } = useContext(LinkedDrafts);
  const without = (taken: Taken): Taken => {
    if (!taken[id]) return taken;
    const { [id]: last, ...rest } = taken;
    void last;
    return rest;
  };
  useLayoutEffect(() => {
    setTaken((taken) => (Object.keys(values).length ? { ...taken, [id]: values } : without(taken)));
    // `values` is a new object at every render, and follows from `deps`.
  }, [...deps, id, setTaken]);
  useLayoutEffect(() => () => setTaken(without), [id, setTaken]);
}

/**
 * The draft of a setting together with all it moves (`linkedChanges`). Every step counts from what the design holds, so
 * a neighbour comes back when the hand does. What the drag stops at is saved as one step for Undo.
 */
export function useLinkedDraft(context: ControlContext, restMs?: number) {
  const { controls, editor } = useEditorShell();
  const { doc } = editor.session;
  const { control, targets } = context;
  const { taken } = useContext(LinkedDrafts);
  const along = (value: unknown, design = doc): Values =>
    targets === 'global'
      ? linkedChanges(controls, (id) => design.globals[id], { [control.id]: value })
      : { [control.id]: value };
  const other = (id: string) => controls.find((one) => one.id === id);
  const isHeld = ([id, value]: [string, unknown], design = doc) =>
    id === control.id
      ? heldValues(context, design).every((held) => isSame(held, value))
      : isSame(design.globals[id] ?? other(id)?.default, value);
  const commands = (design: DesignDoc, value: unknown) =>
    Object.entries(along(value, design))
      .filter((change) => change[0] === control.id || !isHeld(change, design))
      .map(([id, next]): EditorCommand => ({ op: 'set', control: id, targets, value: next }));
  /* A value that counts from the next round or a restart is not shown on the way: a game that starts over at every step
     of a drag can't be judged. */
  const isLive = (id: string) => ((id === control.id ? control : other(id))?.applies ?? 'live') === 'live';

  const { draft, sent, move, pick, settle, row } = useDraft({
    isSaved: (value) => Object.entries(along(value)).every((change) => isHeld(change)),
    isShown: (value) => isSame(context.value, value),
    save: (value) => editor.onCommands((design) => commands(design, value), control.label),
    preview: (value) => {
      const changes = along(value);
      return Object.keys(changes).every(isLive) ? withValues(context, doc, changes) : undefined;
    },
    restMs,
  });

  const { [control.id]: own, ...others } = draft ? along(draft.value) : {};
  void own;
  useTakenAlong(control.id, others, [draft, doc]);

  const by =
    targets === 'global' ? Object.values(taken).find((values) => Object.hasOwn(values, control.id)) : undefined;
  const pulled = by && { value: by[control.id] };
  /** A slider stops where the last one that it pushes has no room left. */
  const held = (value: unknown) => along(value)[control.id];
  return {
    /** What to show in place of the saved value. */
    draft: draft ?? pulled,
    /** What a new step counts from: a list is saved whole, so it must not leave out a change that still waits. */
    base: sent ? sent.value : context.value,
    /** Where it came from, while another setting moves it. */
    was: !draft && pulled && !isSame(pulled.value, context.value) ? context.value : undefined,
    move: (value: unknown) => move(held(value)),
    pick: (value: unknown) => pick(held(value)),
    settle,
    row,
  };
}
