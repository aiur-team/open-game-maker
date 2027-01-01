import { useState } from 'react';

import type { DesignDoc, EditorCommand, EditorDial } from '@ogm/contracts/browser';
import { dialPosition, dialValues, DIAL_END, linkedChanges } from '@ogm/design-log/browser';

import { GlassDevControl, GlassSlider } from '../../../components/glass';
import { useEditorShell } from '../shell';
import type { Compared } from './compare';
import { isLocked, isSame, withValues } from './control-inputs';
import { useTakenAlong } from './linked-draft';
import { useDraft } from './use-draft';

/** One slider that moves several settings. It has no value of its own: where it stands is read from theirs. */
export function DialRow({ dial, compared }: { dial: EditorDial; compared?: Compared }) {
  const { controls, editor } = useEditorShell();
  const { doc } = editor.session;
  const [last, setLast] = useState<number>();
  const byId = (id: string) => controls.find((control) => control.id === id);
  const heldIn = (design: DesignDoc) => (id: string) => design.globals[id] ?? byId(id)?.default;
  const along = (position: number, design = doc) =>
    linkedChanges(controls, heldIn(design), dialValues(dial, controls, position));

  const { draft, move, row } = useDraft({
    isSaved: (position) =>
      Object.entries(along(position as number)).every(([id, value]) => isSame(heldIn(doc)(id), value)),
    save: (position) =>
      editor.onCommands(
        (design) =>
          Object.entries(along(position as number, design)).map(([control, value]): EditorCommand => ({
            op: 'set',
            control,
            targets: 'global',
            value,
          })),
        dial.label,
      ),
    /* A game that starts over at every step of a drag can't be judged. */
    preview: (position) => {
      const values = along(position as number);
      const isLive = Object.keys(values).every((id) => (byId(id)?.applies ?? 'live') === 'live');
      return isLive ? withValues({ targets: 'global' }, doc, values) : undefined;
    },
  });
  useTakenAlong(dial.id, draft ? along(draft.value as number) : {}, [draft, doc]);

  const shown = (id: string) => (compared?.has(id) ? compared.get(id)!.value : heldIn(doc)(id));
  const position = (draft?.value as number | undefined) ?? dialPosition(dial, controls, shown, last);
  const isOff = position === undefined;
  return (
    <div className="host" {...row}>
      <GlassDevControl label={dial.label}>
        <GlassSlider
          aria-label={dial.label}
          aria-valuetext={isOff ? 'Off its line' : undefined}
          data-off={isOff || undefined}
          changed={false}
          min={0}
          max={DIAL_END}
          step={1}
          value={position ?? last ?? DIAL_END / 2}
          disabled={isLocked(editor.session) || Boolean(compared?.size)}
          onChange={({ currentTarget: { valueAsNumber: next } }) => {
            setLast(next);
            move(next);
          }}
        />
      </GlassDevControl>
    </div>
  );
}
