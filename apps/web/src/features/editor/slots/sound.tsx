import { useEffect, useState } from 'react';

import { GlassDevAction, GlassDevControlGroup, GlassDevPanelActions } from '../../../components/glass';
import { useTrackPlayer } from '../../../components/glass/asset-browser/track-player';
import { isSoundSlot, ownName, slotPicks, soundKind, withoutPick } from '../asset-slots';
import { DevPanelControls } from '../DevPanelControls';
import type { ControlContext } from '../control-context';
import { soundKey, useSounding } from '../now-playing';
import { SearchAssets } from '../SearchAssets';
import { useEditorControls, useEditorShell, type EditorPanelProps } from '../shell';
import { SlotBrowser } from '../SlotBrowser';
import { SoundCard, type SoundRow } from './sound/SoundCard';
import { useTracks } from './sound/tracks';

/** Slots of one place stand together, in the order the game declares them. */
function byPlace(slots: readonly ControlContext[]): ControlContext[] {
  const places = [...new Set(slots.map(({ control }) => control.group))];
  return places.flatMap((place) => slots.filter(({ control }) => control.group === place));
}

/**
 * Music and Effects (V2CellarSound.dc.html, V2BlobsSound, V2RestoreBound): a card for each place that plays something.
 * Its tracks play in their rows and come from the asset browser, and the running game gets every change.
 */
export default function Sound({ subcategory: { controls, actions = [] } }: EditorPanelProps<'controls'>) {
  const { gameId, editor } = useEditorShell();
  const { readOnly } = editor.session;
  const list = useEditorControls(controls);
  const slots = byPlace(list.contexts.filter(({ control }) => isSoundSlot(control)));
  const others = list.contexts.filter(({ control }) => !isSoundSlot(control));
  const kind = slots[0] && soundKind(slots[0].control);

  const { heard, missing } = useSounding({ editor });
  const tracks = useTracks(slots.flatMap((slot) => slotPicks(slot).map(({ id }) => id)));
  const rowsOf = (slot: ControlContext): SoundRow[] =>
    slotPicks(slot).map(({ id }) => {
      const track = tracks.track(id);
      const name = ownName(slot.control, id) ?? track.name;
      const key = soundKey({ control: slot.control.id, pick: id });
      return { ...track, name, id: key, asset: id, live: heard.has(key), waits: missing.has(key) };
    });
  const player = useTrackPlayer(slots.flatMap(rowsOf));
  /* A page over the editor has no button to stop a track with. */
  useEffect(() => {
    if (editor.suspendEditorPortals) player.stop();
  }, [editor.suspendEditorPortals]);

  const [picking, setPicking] = useState<{ slot: string; opener: HTMLButtonElement }>();
  const target = slots.find(({ control }) => control.id === picking?.slot);
  // Without edit access the browser closes, and stays closed when that comes back.
  if (picking && readOnly) setPicking(undefined);
  const set = ({ control, targets }: ControlContext, value: unknown) =>
    editor.onCommand({ op: 'set', control: control.id, targets, value });

  return (
    <>
      <SearchAssets path={kind ? ['audio', kind] : ['audio']} />
      {player.audio}
      <div className="ab-albums">
        {list.error ? <p role="alert">{list.error}</p> : null}
        {tracks.failed ? <p role="alert">Could not load assets.</p> : null}
        {slots.map((slot) => (
          <SoundCard
            key={slot.control.id}
            slot={slot}
            rows={rowsOf(slot)}
            player={player}
            disabled={list.disabled}
            onReset={list.changedIds.has(slot.control.id) ? () => list.reset(slot.control.id) : undefined}
            onAdd={(opener) => {
              player.stop();
              setPicking({ slot: slot.control.id, opener });
            }}
            onRemove={(id) => set(slot, withoutPick(slot, id))}
          />
        ))}
      </div>
      {target && picking && !editor.suspendEditorPortals ? (
        <SlotBrowser
          key={picking.slot}
          slot={target}
          gameId={gameId}
          game={editor.game}
          opener={picking.opener}
          onClose={() => setPicking(undefined)}
          onPick={(items, value) => {
            tracks.remember(items);
            set(target, value);
            setPicking(undefined);
          }}
        />
      ) : null}
      {others.length || actions.length ? (
        <fieldset className="set" disabled={list.disabled}>
          <DevPanelControls
            contexts={others}
            changedIds={list.changedIds}
            onReset={list.reset}
            onCommand={editor.onCommand}
            onInstanceCount={editor.onInstanceCount}
          />
          {actions.length ? (
            <GlassDevControlGroup label="Actions" showLabel={false}>
              {actions.map(({ id, label }) => (
                <GlassDevAction key={id} disabled={readOnly} onClick={() => editor.onPanelAction?.(id)}>
                  {label}
                </GlassDevAction>
              ))}
            </GlassDevControlGroup>
          ) : null}
        </fieldset>
      ) : null}
      {/* The boards draw these two only where there is something to revert or save. */}
      {list.changedIds.size ? <GlassDevPanelActions {...list.actions} /> : null}
    </>
  );
}
