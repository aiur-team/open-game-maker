import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import { api, ApiError, refusal } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import { useEditorShell } from './shell';

/** What a creator saved under a name for everyone who edits the game: a fight, or a preset of a settings list. */
export type Saved<Body> = {
  id: string;
  /** The settings list of a preset. */
  list?: string;
  label: string;
  body: Body;
  createdBy: string;
  updatedAt: string;
};
type Kind = 'fight' | 'preset';
/** What the creator calls one of a kind. */
const NOUNS: Record<Kind, string> = { fight: 'layout', preset: 'preset' };

const path = (gameId: string, kind: Kind) => `/games/${encodeURIComponent(gameId)}/editor/saved/${kind}`;
const send = <Body>(url: string, method: 'POST' | 'PATCH', json: unknown) =>
  api<Saved<Body>>(url, { method, json, signal: AbortSignal.timeout(15_000) });
const savedOf = <Body>(gameId: string, kind: Kind) =>
  queryOptions({
    queryKey: ['editor-saved', gameId, kind],
    queryFn: ({ signal }) => api<{ saved: Saved<Body>[] }>(path(gameId, kind), { signal }).then(({ saved }) => saved),
  });

/** For each game and list: the entry that was used or saved last, and those deleted since the page opened. */
type Kept = {
  last?: string;
  /** The `updatedAt` of the entries as the creator last used or saved them, or was told about them. */
  seen: Readonly<Record<string, string | undefined>>;
  deleted: readonly Saved<unknown>[];
};
const nothing: Kept = { seen: {}, deleted: [] };
const kept = createStore<Record<string, Kept | undefined>>()(() => ({}));

/** The entries of one kind, for a preset those of its settings list, and what can be done to them. */
export function useSaved<Body>(kind: Kind, list?: string) {
  const { gameId } = useEditorShell();
  const client = useQueryClient();
  const all = savedOf<Body>(gameId, kind);
  const here = `${gameId} ${kind} ${list ?? ''}`;
  const { last, seen, deleted } = useStore(kept, (every) => every[here] ?? nothing) as Kept & {
    deleted: readonly Saved<Body>[];
  };
  const keep = (next: (now: Kept) => Partial<Kept>) =>
    kept.setState((every) => {
      const now = every[here] ?? nothing;
      return { [here]: { ...now, ...next(now) } };
    });
  const {
    data,
    isError: failed,
    errorUpdateCount,
  } = useQuery({
    ...all,
    /* It may only be out of reach for a moment, and saving waits for it. */
    refetchInterval: ({ state }) => (state.status === 'error' ? 5_000 : false),
  });
  /* Trying again puts the query back to loading. Until something was read it still counts as failed, or a button that
     depends on it goes off and on with every try, and the focus is lost. */
  const isError = failed || (!data && errorUpdateCount > 0);
  const without = <Entry extends { id: string }>(entries: readonly Entry[] = [], { id }: { id: string }) =>
    entries.filter((entry) => entry.id !== id);
  const see = ({ id, updatedAt }: Saved<Body>) => keep((now) => ({ seen: { ...now.seen, [id]: updatedAt } }));
  const onError = (error: unknown) =>
    pushToast(
      refusal(error, 'saved_changed')
        ? `Not saved: someone else saved this ${NOUNS[kind]} too. Save again to replace theirs.`
        : error instanceof ApiError && error.status === 409
          ? `Not saved. Delete a ${NOUNS[kind]} first.`
          : 'Not saved',
    );

  /** Saves under a name. The name of a saved one replaces that one. */
  const save = useMutation({
    /* Offline is a failure to tell, not a reason to wait. */
    networkMode: 'always',
    mutationFn: async ({ label, body }: { label: string; body: Body }) => {
      const before = client.getQueryData(all.queryKey);
      const now = await client.fetchQuery({ ...all, staleTime: 0, networkMode: 'always' });
      /* A deleted one that came back may have the same name as another. The one used last goes first. */
      const named = now.filter((entry) => entry.list === list && entry.label === label);
      const same = named.find(({ id }) => id === last) ?? named[0];
      if (!same) return send<Body>(path(gameId, kind), 'POST', { list, label, body });
      const known = seen[same.id] ?? before?.find(({ id }) => id === same.id)?.updatedAt ?? 'never';
      try {
        return await send<Body>(`${path(gameId, kind)}/${encodeURIComponent(same.id)}`, 'PATCH', { body, seen: known });
      } catch (error) {
        if (refusal(error, 'saved_changed')) see(same);
        throw error;
      }
    },
    onSuccess: (entry) => {
      keep(() => ({ last: entry.id }));
      see(entry);
      client.setQueryData(all.queryKey, (now) => [entry, ...without(now, entry)]);
    },
    onError,
  });
  /** Deletes one, or brings it back. */
  const remove = useMutation({
    networkMode: 'always',
    mutationFn: ({ entry, gone }: { entry: Saved<Body>; gone: boolean }) =>
      send<Body>(`${path(gameId, kind)}/${encodeURIComponent(entry.id)}`, 'PATCH', { deleted: gone }),
    onSuccess: (now, { entry, gone }) => {
      see(now);
      keep(({ deleted: now }) => ({ deleted: gone ? [...without(now, entry), entry] : without(now, entry) }));
      client.setQueryData(all.queryKey, (now) => (gone ? without(now, entry) : [...without(now, entry), entry]));
    },
    onError,
  });
  const entries = data?.filter((entry) => entry.list === list && deleted.every(({ id }) => id !== entry.id));
  const use = (id: string) => {
    keep(() => ({ last: id }));
    const used = data?.find((entry) => entry.id === id);
    if (used) see(used);
  };
  return { entries, isError, last, deleted, save, remove, use };
}

/** The first name of this kind that no entry has yet, such as "Fight 2". */
export function freeName(noun: string, taken: readonly { label: string }[]): string {
  const labels = new Set(taken.map(({ label }) => label));
  let next = 1;
  while (labels.has(`${noun} ${next}`)) next += 1;
  return `${noun} ${next}`;
}
