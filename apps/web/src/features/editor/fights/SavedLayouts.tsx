import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import { arenaDeclares } from '@ogm/contracts/browser';

import { Icon } from '../../../components/Icon';
import { GlassBoardButton, GlassEditorAlbum, GlassEditorTrack, GlassInput } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { pushToast } from '../../../lib/notify/slice';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { goAcross, keepInputKeys } from '../settings/keys';
import { EditorIcon, useEditorShell } from '../shell';
import { changeFight, fightList, newFight, type SavedFight } from './fight-api';
import './fights.css';

/** For each game: the fight that was loaded or saved last, and those deleted since the page opened. */
type Kept = { last?: string; deleted: readonly SavedFight[] };
const nothing: Kept = { deleted: [] };
const kept = createStore<Record<string, Kept | undefined>>()(() => ({}));
const keep = (gameId: string, next: Partial<Kept>) =>
  kept.setState((all) => ({ [gameId]: { ...(all[gameId] ?? nothing), ...next } }));

const failed = (error: unknown) =>
  pushToast(error instanceof ApiError && error.status === 409 ? 'Not saved. Delete a layout first.' : 'Not saved');
const things = (count: number) => `${count} thing${count === 1 ? '' : 's'}`;

function useFights() {
  const { gameId, editor } = useEditorShell();
  const { arena, session } = editor;
  const list = useQuery({
    ...fightList(gameId),
    /* It may only be out of reach for a moment, and saving waits for it. */
    refetchInterval: ({ state }) => (state.status === 'error' ? 5_000 : false),
  });
  const { last, deleted } = useStore(kept, (all) => all[gameId] ?? nothing);
  const ready = !session.readOnly && !!arena?.available && !arena.pending && !arena.recoveryRequired;
  return { gameId, arena, manifest: editor.manifest, list, last, deleted, ready };
}

/** Load layout and Save layout, in the arena's gear. `focus` is the one that takes the focus back. */
export function LayoutButtons({ focus, onOpen }: { focus?: 'load' | 'save'; onOpen(what: 'load' | 'save'): void }) {
  const { arena, list, deleted, ready } = useFights();
  /* With an error the list opens too: it says so. */
  const some = list.isError || deleted.length > 0 || !!list.data?.length;
  return (
    <ButtonRow>
      <PanelButton tone="ghost" autoFocus={focus === 'load'} disabled={!ready || !some} onClick={() => onOpen('load')}>
        Load layout
      </PanelButton>
      <PanelButton
        tone="ghost"
        autoFocus={focus === 'save'}
        disabled={!ready || !list.data || !arena?.layout.length}
        onClick={() => onOpen('save')}
      >
        Save layout
      </PanelButton>
    </ButtonRow>
  );
}

/** Asks for the name. The name of a saved layout replaces that one. */
export function LayoutName({ onClose }: { onClose(): void }) {
  const { gameId, arena, list, last, deleted, ready } = useFights();
  const client = useQueryClient();
  const [label, setLabel] = useState(() => {
    const placed = new Set(arena?.layout.map(({ id }) => id));
    /* After Undo or in another session, what stands there may have nothing to do with the last one. */
    const now = JSON.stringify(arena?.layout);
    const isLast = ({ id }: SavedFight) => id === last;
    const same = (list.data ?? []).filter(({ body }) => JSON.stringify(body) === now);
    const loaded =
      same.find(isLast) ??
      same[0] ??
      list.data?.find((fight) => isLast(fight) && fight.body.some((thing) => placed.has(thing.id)));
    if (loaded) return loaded.label;
    const taken = new Set([...(list.data ?? []), ...deleted].map((fight) => fight.label));
    let next = 1;
    while (taken.has(`Fight ${next}`)) next += 1;
    return `Fight ${next}`;
  });
  const name = label.trim();
  const save = useMutation({
    /* Offline is a failure to tell, not a reason to wait. */
    networkMode: 'always',
    mutationFn: async () => {
      const body = arena!.layout;
      const saved = await client.fetchQuery({ ...fightList(gameId), staleTime: 0, networkMode: 'always' });
      /* A deleted one that came back may have the same name as another. The loaded one goes first. */
      const named = saved.filter((fight) => fight.label === name);
      const same = named.find(({ id }) => id === last) ?? named[0];
      return same ? changeFight(gameId, same.id, { body }) : newFight(gameId, { label: name, body });
    },
    onSuccess: (fight) => {
      keep(gameId, { last: fight.id });
      client.setQueryData(fightList(gameId).queryKey, (now = []) => [
        fight,
        ...now.filter(({ id }) => id !== fight.id),
      ]);
    },
    onError: failed,
  });
  const disabled = !ready || !name || !arena?.layout.length;
  return (
    <form
      className="set fight-name"
      onKeyDown={(event) => {
        keepInputKeys(event);
        /* A caret moves in the name; a controller goes on to the buttons. */
        if (!event.isPropagationStopped()) goAcross(event);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && !save.isPending) save.mutate(undefined, { onSuccess: onClose });
      }}
    >
      <GlassInput
        aria-label="Layout name"
        autoFocus
        maxLength={60}
        value={label}
        onChange={({ currentTarget }) => setLabel(currentTarget.value)}
      />
      <PanelButton type="submit" tone="go" disabled={disabled}>
        Save
      </PanelButton>
      <GlassBoardButton className="gb round" aria-label="Cancel" onClick={onClose}>
        <Icon name="close" size={18} />
      </GlassBoardButton>
    </form>
  );
}

/** The saved layouts, newest first. Pressing one puts it in the arena, as one step for Undo. */
export function SavedLayouts({ onClose }: { onClose(): void }) {
  const { gameId, arena, manifest, list, deleted, ready } = useFights();
  const client = useQueryClient();
  const remove = useMutation({
    networkMode: 'always',
    mutationFn: ({ fight, gone }: { fight: SavedFight; gone: boolean }) =>
      changeFight(gameId, fight.id, { deleted: gone }),
    onSuccess: (_, { fight, gone }) => {
      const others = (fights: readonly SavedFight[] = []) => fights.filter(({ id }) => id !== fight.id);
      const now = kept.getState()[gameId]?.deleted;
      keep(gameId, { deleted: gone ? [...others(now), fight] : others(now) });
      client.setQueryData(fightList(gameId).queryKey, (saved) => (gone ? others(saved) : [...others(saved), fight]));
    },
    onError: failed,
  });
  const load = ({ id, body }: SavedFight) => {
    /* The game refuses a whole layout for one thing it does not know. */
    const layout = body.filter(arenaDeclares(manifest) ?? (() => false));
    if (!arena?.edit(() => layout)) return;
    keep(gameId, { last: id });
    const lost = body.length - layout.length;
    if (lost) pushToast(`${things(lost)} ${lost === 1 ? 'is' : 'are'} no longer in the game`);
    onClose();
  };
  const fights = [...(list.data ?? []).filter(({ id }) => deleted.every((fight) => fight.id !== id)), ...deleted].sort(
    (left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id),
  );
  return (
    <div className="ab-albums fights">
      <GlassEditorAlbum
        label="Layouts"
        count={list.data && fights.length - deleted.length}
        action={
          <GlassBoardButton className="gb round" aria-label="Close the layouts" autoFocus onClick={onClose}>
            <Icon name="close" size={18} />
          </GlassBoardButton>
        }
      >
        {list.isError ? <p role="alert">Could not read the layouts</p> : null}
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
                  onClick={() => remove.isPending || remove.mutate({ fight, gone: !gone })}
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
