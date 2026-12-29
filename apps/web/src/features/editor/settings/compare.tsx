import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';

import type { DesignDoc, Patch } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';

import { showDesign } from '../frame-designs';
import type { PanelChange } from '../panel-changes';
import { useEditorShell, type EditorControls } from '../shell';
import { PanelButton } from './ButtonRow';
import './filter.css';

/** What a change is compared with, by the setting it is on. */
export type Compared = ReadonlyMap<string, { value: unknown }>;

/** A change that shows at once. The others count from the next floor or a restart, so there is nothing to see now. */
const showsNow = ({ context: { control }, structural }: PanelChange) =>
  !structural && (control.applies ?? 'live') === 'live';

/** Each value of these changes: where the design keeps it, and what players have there. */
const held = (changes: readonly PanelChange[]) =>
  changes.flatMap(({ context: { control }, values, baseValues, effectiveBaseValues }) =>
    values.flatMap(({ targets }) =>
      (targets === 'global' ? ['global'] : targets).map((id) => {
        const key = `${control.id}@${id}`;
        return {
          id,
          name: control.id,
          saved: effectiveBaseValues?.[key] ?? baseValues[key] ?? control.default,
        };
      }),
    ),
  );

/** The change that gives a design these values. One that is `undefined` is taken out. */
function patchesFor(doc: DesignDoc, values: readonly { id: string; name: string; value: unknown }[]): Patch[] {
  return values.flatMap(({ id, name, value }): Patch[] => {
    const holder = id === 'global' ? doc.globals : doc.entities[id]?.props;
    if (!holder) return [];
    const path = id === 'global' ? ['globals', name] : ['entities', id, 'props', name];
    if (value === undefined) return [{ op: 'remove', path }];
    return [{ op: name in holder ? 'replace' : 'add', path, value }];
  });
}

/**
 * Shows the running game the values that players have, for as long as Compare is held. Nothing is saved, and Undo does
 * not notice. The first design after it is the creator's own again, as it is by then.
 */
export function useCompare(list: EditorControls) {
  const { editor, sessionStore } = useEditorShell();
  const { frame, session } = editor;
  const [isOn, setOn] = useState(false);
  const changes = list.changed.filter(showsNow);
  const sent = useRef<ReturnType<typeof held>>([]);
  const running = useRef(frame);
  running.current = frame;
  /* Again when a change is saved meanwhile: the game was then sent the design with it. */
  useEffect(() => {
    if (!isOn) return;
    const { doc, headRev } = sessionStore.getState();
    sent.current = held(changes);
    const patches = patchesFor(
      doc,
      sent.current.map(({ saved, ...place }) => ({ ...place, value: saved })),
    );
    showDesign(frame, headRev, apply(doc, patches), patches, () => undefined);
  }, [isOn, frame, session.doc, session.headRev]);
  useEffect(() => {
    if (!isOn) return;
    return () => {
      const { doc, headRev } = sessionStore.getState();
      const patches = patchesFor(
        doc,
        sent.current.map(({ id, name }) => ({
          ...{ id, name },
          value: (id === 'global' ? doc.globals : doc.entities[id]?.props)?.[name],
        })),
      );
      showDesign(running.current, headRev, doc, patches, () => undefined);
    };
  }, [isOn, sessionStore]);
  const compared: Compared = new Map(
    isOn
      ? list.contexts.flatMap(({ control, targets }) => {
          const change = changes.find(
            ({ context }) => context.control.id === control.id && String(context.targets) === String(targets),
          );
          return change ? [[control.id, { value: held([change])[0]?.saved }] as const] : [];
        })
      : [],
  );
  return { compared, isOn, setOn, disabled: !isOn && (!frame || session.readOnly || !changes.length) };
}

/**
 * Plays the saved values while it is held, by a finger, the mouse or a key. A controller and a screen reader only
 * click: the first click turns it on, the next one off.
 */
export function CompareButton({ compare }: { compare: ReturnType<typeof useCompare> }) {
  const { isOn, setOn, disabled } = compare;
  useEffect(() => {
    if (!isOn) return;
    const off = () => setOn(false);
    const hidden = () => document.hidden && off();
    window.addEventListener('pointerup', off, true);
    window.addEventListener('pointercancel', off, true);
    window.addEventListener('blur', off);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pointerup', off, true);
      window.removeEventListener('pointercancel', off, true);
      window.removeEventListener('blur', off);
      document.removeEventListener('visibilitychange', hidden);
      /* The button can go while it is held: the panel is folded, or a room opens. */
      off();
    };
  }, [isOn, setOn]);
  const byKey = (on: boolean) => (event: KeyboardEvent) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    /* No click of its own. */
    event.preventDefault();
    if (!event.repeat) setOn(on);
  };
  return (
    <PanelButton
      tone="ghost"
      className="hold"
      aria-pressed={isOn}
      disabled={disabled}
      onPointerDown={({ button }: PointerEvent) => button === 0 && setOn(true)}
      onKeyDown={byKey(true)}
      onKeyUp={byKey(false)}
      onBlur={() => setOn(false)}
      onClick={({ detail }: MouseEvent) => detail === 0 && setOn(!isOn)}
      onContextMenu={(event: MouseEvent) => event.preventDefault()}
    >
      Compare
    </PanelButton>
  );
}
