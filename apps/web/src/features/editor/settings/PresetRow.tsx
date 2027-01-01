import { useEffect, useRef, useState, type RefObject } from 'react';

import type { ControlDecl, EditorPreset } from '@ogm/contracts/browser';

import { GlassBoardButton } from '../../../components/glass';
import { pushToast } from '../../../lib/notify/slice';
import { lightIn, type Light, type LookPreset } from '../look/light';
import { freeName, useSaved, type Saved } from '../saved';
import { EditorIcon, useEditorShell } from '../shell';
import { createIntent } from '../transactions';
import { isLocked } from './control-inputs';
import { NameForm } from './NameForm';
import { lookChange, valuesNow } from './presets';
import './preset-row.css';

type Declared = EditorPreset & LookPreset;

/**
 * The presets of a settings list (prototypes/ui/editor-presets): the game's own, then those its makers saved. A tap sets
 * all values of one as a single step for Undo. A preset is lit while the design has every value it names.
 */
export function PresetRow({
  list,
  declared,
  controls,
  light,
  isLook = false,
  place = 'top',
  isSaved,
}: {
  /** The list they belong to, such as `arena/settings`. */
  list: string;
  declared: readonly EditorPreset[];
  /** The settings of the list that a preset can keep. */
  controls: readonly ControlDecl[];
  /** The light of the running scene, which its looks keep too. */
  light?: Light;
  /** Each is a picture with its name under it (prototypes/ui/editor-look). */
  isLook?: boolean;
  /** The boards draw no presets. While there are none, the button that keeps the first ends the list. */
  place?: 'top' | 'end';
  /** The first was just saved at the end of the list, so the row above the settings takes the focus. */
  isSaved?: RefObject<boolean>;
}) {
  const { controls: all, editor, sessionStore } = useEditorShell();
  const { session } = editor;
  const { entries, last, deleted, save, remove, use } = useSaved<LookPreset>('preset', list);
  const [naming, setNaming] = useState<boolean>();
  const [isChanging, setChanging] = useState(false);
  const disabled = isLocked(session);
  const own = [...(entries ?? []), ...(isChanging ? deleted : [])].sort(
    (left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id),
  );
  const canChange = own.length + deleted.length > 0;
  const isHere = (place === 'top') === (declared.length > 0 || canChange || light !== undefined);

  const rail = useRef<HTMLDivElement>(null);
  const isLit = (preset: LookPreset) => {
    const { commands, usable } = lookChange(all, session.doc, preset, light);
    return usable > 0 && commands.length === 0;
  };
  const lit = [...(declared as readonly Declared[]), ...own.map(({ id, body }) => ({ id, ...body }))].find(isLit)?.id;
  /* One that was just saved, or lit by Undo, may stand outside the rail. */
  useEffect(() => {
    rail.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [lit, naming]);
  useEffect(() => {
    if (isHere && place === 'top' && isSaved) isSaved.current = false;
  }, [isHere, isSaved, place]);

  const apply = (label: string, preset: LookPreset) => {
    void sessionStore.getState().edit?.((doc) => {
      const { commands, lost } = lookChange(all, doc, preset, light);
      if (lost) pushToast(`${lost} setting${lost === 1 ? ' is' : 's are'} no longer in the game`);
      return commands.length ? createIntent(doc, commands, label) : undefined;
    });
  };

  if (!isHere) return null;
  if (naming)
    return (
      <NameForm
        label="Preset name"
        name={own.find(({ id }) => id === last)?.label ?? freeName('Preset', [...own, ...deleted])}
        disabled={disabled || save.isPending}
        onSave={(label) => {
          if (isSaved && place === 'end') isSaved.current = true;
          save.mutate(
            {
              label,
              body: {
                values: valuesNow(controls, session.doc),
                ...(light && { lights: { [light.scene]: lightIn(session.doc, light) } }),
              },
            },
            { onSuccess: () => setNaming(false) },
          );
        }}
        onClose={() => setNaming(false)}
      />
    );
  const chip = (key: string, label: string, preset: LookPreset & { picture?: string }, onUse?: () => void) => (
    <GlassBoardButton
      key={key}
      className={isLook ? 'look-pic' : 'fb'}
      aria-pressed={isLit(preset)}
      disabled={disabled}
      onClick={() => {
        apply(label, preset);
        onUse?.();
      }}
    >
      {isLook ? (
        <>
          <span className="im">
            {preset.picture ? <img src={preset.picture} alt="" /> : <EditorIcon name="sun" size={20} />}
          </span>
          <span className="nm">{label}</span>
        </>
      ) : (
        label
      )}
    </GlassBoardButton>
  );
  const removal = (entry: Saved<LookPreset>) => {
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
    <div className={isLook ? 'presets looks' : 'presets'} role="group" aria-label="Presets">
      <div className="rail" ref={rail}>
        {declared.map((preset) => chip(`game ${preset.id}`, preset.label, preset))}
        {own.map((entry) =>
          isChanging ? removal(entry) : chip(entry.id, entry.label, entry.body, () => use(entry.id)),
        )}
      </div>
      <GlassBoardButton
        className={isLook ? 'gb round' : 'fb ic'}
        aria-label={isLook ? 'Keep this look' : 'Keep these values as a preset'}
        /* It has the focus back when the name is closed. */
        autoFocus={naming === false || (place === 'top' && isSaved?.current)}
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
