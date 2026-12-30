import { useEffect, useRef, useState } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import { NameForm } from '../settings/NameForm';
import { EditorIcon, useEditorShell, type EditorCrumb, type EditorThing } from '../shell';
import { Crumbs } from '../shell/Crumbs';
import { usePlacedThings } from '../tools/placed-things';
import { nameOf, numbered } from '../tools/thing-names';

/** `Thing.name` holds no more. */
const NAME_MAX = 40;

/**
 * Over the properties: what the thing is called, which can be changed, or how many there are. Where they take the cards'
 * place, that is the end of the path (V2PlaceEdit).
 */
export function ThingHead({
  thing,
  from,
  close,
  onClose,
}: {
  thing: EditorThing;
  /** The category, one step up. */
  from?: EditorCrumb;
  close: string;
  onClose(): void;
}) {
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
  const closing = (
    <GlassBoardButton className="gb round" aria-label={close} onClick={onClose}>
      <EditorIcon name={size === 'landscape' ? 'right' : 'down'} size={18} />
    </GlassBoardButton>
  );
  if (from)
    return (
      <div className="ab-navrow">
        <Crumbs crumbs={[from, { label: name }]}>
          <GlassBoardButton
            ref={title}
            className="ab-crumb"
            aria-current="page"
            aria-label={found ? `Name: ${name}` : undefined}
            disabled={found && things.disabled}
            onClick={found && (() => setNaming(true))}
          >
            {name}
          </GlassBoardButton>
        </Crumbs>
        <div className="ab-tools">{closing}</div>
      </div>
    );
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
      {closing}
    </div>
  );
}
