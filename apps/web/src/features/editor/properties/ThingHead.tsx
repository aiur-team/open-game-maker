import { useEffect, useRef, useState } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import { NameForm } from '../settings/NameForm';
import { EditorIcon, useEditorShell, type EditorThing } from '../shell';
import { usePlacedThings } from '../tools/placed-things';
import { nameOf, numbered } from '../tools/thing-names';

/** `Thing.name` holds no more. */
const NAME_MAX = 40;

/** Over the properties: what the thing is called, which can be changed, or how many there are. */
export function ThingHead({ thing, close, onClose }: { thing: EditorThing; close: string; onClose(): void }) {
  const { size } = useEditorShell();
  const things = usePlacedThings();
  const [naming, setNaming] = useState(false);
  const title = useRef<HTMLButtonElement>(null);
  const wasNaming = useRef(false);
  useEffect(() => {
    if (wasNaming.current && !naming) title.current?.focus();
    wasNaming.current = naming;
  }, [naming]);
  /* As in the slot: a scene's piece goes by another unit once it was moved. */
  const found = things.selection.length > 1 ? undefined : things.thing(things.map ? things.selection[0] : thing.id);
  if (found && naming)
    return (
      <div className="hd">
        <NameForm
          label="Name"
          name={nameOf(things, found)}
          maxLength={NAME_MAX}
          mayBeEmpty
          disabled={things.disabled}
          onSave={(name) => {
            setNaming(false);
            /* Its own number is no name: it goes on counting. */
            const next = name === '' || name === numbered(things, found) ? undefined : name;
            if (next !== found.thing.name) things.set([found.id], { thing: { name: next } });
          }}
          onClose={() => setNaming(false)}
        />
      </div>
    );
  const name = found ? nameOf(things, found) : thing.label;
  return (
    <div className="hd">
      {found ? (
        <GlassBoardButton
          ref={title}
          className="title"
          aria-label={`Name: ${name}`}
          disabled={things.disabled}
          onClick={() => setNaming(true)}
        >
          <span>{name}</span>
          <EditorIcon name="edit" size={16} />
        </GlassBoardButton>
      ) : (
        <span className="h3">{name}</span>
      )}
      <GlassBoardButton className="gb round" aria-label={close} onClick={onClose}>
        <EditorIcon name={size === 'landscape' ? 'right' : 'down'} size={18} />
      </GlassBoardButton>
    </div>
  );
}
