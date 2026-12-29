import { useState } from 'react';

import { arenaDeclares, type ArenaPlacement } from '@ogm/contracts/browser';

import { Icon } from '../../../components/Icon';
import { GlassBoardButton, GlassEditorAlbum, GlassEditorTrack } from '../../../components/glass';
import { pushToast } from '../../../lib/notify/slice';
import { freeName, useSaved, type Saved } from '../saved';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { NameForm } from '../settings/NameForm';
import { EditorIcon, useEditorShell } from '../shell';
import './fights.css';

/** A layout of the arena that a creator saved under a name. */
export type SavedFight = Saved<ArenaPlacement[]>;

const things = (count: number) => `${count} thing${count === 1 ? '' : 's'}`;

function useFights() {
  const { editor } = useEditorShell();
  const { arena, session } = editor;
  const ready = !session.readOnly && !!arena?.available && !arena.pending && !arena.recoveryRequired;
  return { ...useSaved<ArenaPlacement[]>('fight'), arena, manifest: editor.manifest, ready };
}

/** Load layout and Save layout, in the arena's gear. `focus` is the one that takes the focus back. */
export function LayoutButtons({ focus, onOpen }: { focus?: 'load' | 'save'; onOpen(what: 'load' | 'save'): void }) {
  const { arena, entries, isError, deleted, ready } = useFights();
  /* With an error the list opens too: it says so. */
  const some = isError || deleted.length > 0 || !!entries?.length;
  return (
    <ButtonRow>
      <PanelButton tone="ghost" autoFocus={focus === 'load'} disabled={!ready || !some} onClick={() => onOpen('load')}>
        Load layout
      </PanelButton>
      <PanelButton
        tone="ghost"
        autoFocus={focus === 'save'}
        disabled={!ready || !entries || !arena?.layout.length}
        onClick={() => onOpen('save')}
      >
        Save layout
      </PanelButton>
    </ButtonRow>
  );
}

/** Asks for the name. The name of a saved layout replaces that one. */
export function LayoutName({ onClose }: { onClose(): void }) {
  const { arena, entries = [], last, deleted, save, ready } = useFights();
  const [name] = useState(() => {
    const placed = new Set(arena?.layout.map(({ id }) => id));
    /* After Undo or in another session, what stands there may have nothing to do with the last one. */
    const now = JSON.stringify(arena?.layout);
    const isLast = ({ id }: SavedFight) => id === last;
    const same = entries.filter(({ body }) => JSON.stringify(body) === now);
    const loaded =
      same.find(isLast) ??
      same[0] ??
      entries.find((fight) => isLast(fight) && fight.body.some((thing) => placed.has(thing.id)));
    return loaded?.label ?? freeName('Fight', [...entries, ...deleted]);
  });
  return (
    <div className="set">
      <NameForm
        label="Layout name"
        name={name}
        disabled={!ready || !arena?.layout.length || save.isPending}
        onSave={(label) => save.mutate({ label, body: arena!.layout }, { onSuccess: onClose })}
        onClose={onClose}
      />
    </div>
  );
}

/** The saved layouts, newest first. Pressing one puts it in the arena, as one step for Undo. */
export function SavedLayouts({ onClose }: { onClose(): void }) {
  const { arena, manifest, entries, isError, deleted, remove, use, ready } = useFights();
  const load = ({ id, body }: SavedFight) => {
    /* The game refuses a whole layout for one thing it does not know. */
    const layout = body.filter(arenaDeclares(manifest) ?? (() => false));
    if (!arena?.edit(() => layout)) return;
    use(id);
    const lost = body.length - layout.length;
    if (lost) pushToast(`${things(lost)} ${lost === 1 ? 'is' : 'are'} no longer in the game`);
    onClose();
  };
  const fights = [...(entries ?? []), ...deleted].sort(
    (left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id),
  );
  return (
    <div className="ab-albums fights">
      <GlassEditorAlbum
        label="Layouts"
        count={entries?.length}
        action={
          <GlassBoardButton className="gb round" aria-label="Close the layouts" autoFocus onClick={onClose}>
            <Icon name="close" size={18} />
          </GlassBoardButton>
        }
      >
        {isError ? <p role="alert">Could not read the layouts</p> : null}
        {fights.map((fight) => {
          const gone = deleted.includes(fight);
          return (
            <GlassEditorTrack
              key={fight.id}
              name={fight.label}
              dimmed={gone}
              onOpen={gone || !ready ? undefined : () => load(fight)}
              action={
                <GlassBoardButton
                  className="gb round"
                  aria-label={gone ? `Bring ${fight.label} back` : `Delete ${fight.label}`}
                  disabled={!ready}
                  onClick={() => remove.isPending || remove.mutate({ entry: fight, gone: !gone })}
                >
                  <EditorIcon name={gone ? 'undo' : 'minus'} size={18} />
                </GlassBoardButton>
              }
            >
              <span className="ab-tsub">
                <span>{gone ? 'Deleted' : things(fight.body.length)}</span>
              </span>
            </GlassEditorTrack>
          );
        })}
      </GlassEditorAlbum>
    </div>
  );
}
