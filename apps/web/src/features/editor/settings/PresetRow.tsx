import { useEffect, useRef, useState } from 'react';

import type { ControlDecl, EditorPreset } from '@ogm/contracts/browser';

import { GlassBoardButton } from '../../../components/glass';
import { pushToast } from '../../../lib/notify/slice';
import { freeName, useSaved, type Saved } from '../saved';
import { EditorIcon, useEditorShell } from '../shell';
import { createIntent } from '../transactions';
import { isLocked } from './control-inputs';
import { NameForm } from './NameForm';
import { presetChange, valuesNow } from './presets';
import './preset-row.css';

type Values = Pick<EditorPreset, 'values'>;

/**
 * The presets of a settings list (prototypes/ui/editor-presets): the game's own, then those its makers saved. A tap sets
 * all values of one as a single step for Undo. A preset is lit while the design has every value it names.
 */
export function PresetRow({
  list,
  declared,
  controls,
}: {
  /** The list they belong to, such as `arena/settings`. */
  list: string;
  declared: readonly EditorPreset[];
  /** The settings of the list that a preset can keep. */
  controls: readonly ControlDecl[];
}) {
  const { controls: all, editor, sessionStore } = useEditorShell();
  const { session } = editor;
  const { entries, last, deleted, save, remove, use } = useSaved<Values>('preset', list);
  const [naming, setNaming] = useState<boolean>();
  const [isChanging, setChanging] = useState(false);
  const disabled = isLocked(session);
  const own = [...(entries ?? []), ...(isChanging ? deleted : [])].sort(
    (left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id),
  );
  const canChange = own.length + deleted.length > 0;

  const rail = useRef<HTMLDivElement>(null);
  const isLit = ({ values }: Values) => {
    const { commands, usable } = presetChange(all, session.doc, values);
    return usable > 0 && commands.length === 0;
  };
  const lit = [...declared, ...own.map(({ id, body }) => ({ id, ...body }))].find(isLit)?.id;
  /* One that was just saved, or lit by Undo, may stand outside the rail. */
  useEffect(() => {
    rail.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [lit, naming]);

  const apply = (label: string, { values }: Values) => {
    void sessionStore.getState().edit?.((doc) => {
      const { commands, lost } = presetChange(all, doc, values);
      if (lost) pushToast(`${lost} setting${lost === 1 ? ' is' : 's are'} no longer in the game`);
      return commands.length ? createIntent(doc, commands, label) : undefined;
    });
  };

  if (naming)
    return (
      <NameForm
        label="Preset name"
        name={own.find(({ id }) => id === last)?.label ?? freeName('Preset', [...own, ...deleted])}
        disabled={disabled || save.isPending}
        onSave={(label) =>
          save.mutate(
            { label, body: { values: valuesNow(controls, session.doc) } },
            { onSuccess: () => setNaming(false) },
          )
        }
        onClose={() => setNaming(false)}
      />
    );
  const chip = (key: string, label: string, preset: Values, onUse?: () => void) => (
    <GlassBoardButton
      key={key}
      className="fb"
      aria-pressed={isLit(preset)}
      disabled={disabled}
      onClick={() => {
        apply(label, preset);
        onUse?.();
      }}
    >
      {label}
    </GlassBoardButton>
  );
  const removal = (entry: Saved<Values>) => {
    const gone = deleted.includes(entry);
    return (
      <GlassBoardButton
        key={entry.id}
        className={gone ? 'fb gone' : 'fb go-away'}
        aria-label={gone ? `Bring ${entry.label} back` : `Delete ${entry.label}`}
        disabled={session.readOnly}
        onClick={() => remove.isPending || remove.mutate({ entry, gone: !gone })}
      >
        <EditorIcon name={gone ? 'undo' : 'minus'} size={gone ? 16 : 18} stroke={2.4} />
        {entry.label}
      </GlassBoardButton>
    );
  };
  return (
    <div className="presets" role="group" aria-label="Presets">
      <div className="rail" ref={rail}>
        {declared.map((preset) => chip(`game ${preset.id}`, preset.label, preset))}
        {own.map((entry) =>
          isChanging ? removal(entry) : chip(entry.id, entry.label, entry.body, () => use(entry.id)),
        )}
      </div>
      <GlassBoardButton
        className="fb ic"
        aria-label="Keep these values as a preset"
        /* It has the focus back when the name is closed. */
        autoFocus={naming === false}
        disabled={disabled || !entries}
        onClick={() => setNaming(true)}
      >
        <EditorIcon name="plus" size={18} />
      </GlassBoardButton>
      {canChange ? (
        <GlassBoardButton
          className="fb ic"
          aria-label="Change your presets"
          aria-pressed={isChanging}
          onClick={() => setChanging(!isChanging)}
        >
          <EditorIcon name="edit" size={18} />
        </GlassBoardButton>
      ) : null}
    </div>
  );
}
