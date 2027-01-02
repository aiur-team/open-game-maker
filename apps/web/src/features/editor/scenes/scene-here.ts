import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';

import type { SceneDoc, SceneHere } from '@ogm/contracts/browser';

import { pushToast } from '../../../lib/notify/slice';
import type { GameFrameController } from '../frame';
import { cellKey, historyOf, redo, undo } from '../map/edit';
import { useOpenMap } from '../map/open-map';
import { packFor, type MapPack } from '../map/pack';
import { useEditorShell } from '../shell';
import { decideScene, newEditorScene, sceneList } from './scene-api';
import { onOtherAccount } from './scene-draft';
import {
  draftDrawing,
  isDrawingSaved,
  saveScene,
  sceneWork,
  setSceneDrawing,
  startScene,
  useSceneWork,
} from './scene-work';

type Frame = Pick<GameFrameController, 'sceneHere' | 'applyHere'>;
type Place = {
  /** Where the player stands. Without it, `error` says why nothing can be changed there. */
  here?: SceneHere;
  /** The scene its steps are kept under: a saved one, or a stand-in until the first change makes one. */
  scene: string;
  made: boolean;
  /** What the running game shows of it. */
  shown?: SceneDoc;
  error?: string;
  /** The place is on the canvas now. */
  open: boolean;
};

/** One place for each game, kept while the page lives, as the steps in it are (`scene-work.ts`). */
const usePlaces = create<Record<string, Place | undefined>>()(() => ({}));
/* They go with the steps in them, which are the account's. */
onOtherAccount(() => usePlaces.setState({}, true));
const placeOf = (gameId: string) => usePlaces.getState()[gameId];
const keep = (gameId: string, next: Partial<Place>) => {
  const place = placeOf(gameId);
  if (place) usePlaces.setState({ [gameId]: { ...place, ...next } });
};

const drawingOf = (gameId: string) => sceneWork(gameId, placeOf(gameId)?.scene ?? '').drawing;

/** Asks the running game where the player stands. The same place goes on with the steps it had. */
async function stand(gameId: string, frame: Frame, signal: AbortSignal): Promise<void> {
  const said = await frame.sceneHere?.().catch(() => undefined);
  if (signal.aborted || !said) return;
  const here = said.ok ? said.here : undefined;
  if (!here) {
    const error = said.ok ? undefined : said.reason;
    return usePlaces.setState({ [gameId]: { scene: '', made: false, open: true, error } });
  }
  const before = placeOf(gameId);
  if (before?.here?.key === here.key) return keep(gameId, { here, open: true, error: undefined });
  const scene = here.from?.scene ?? `here:${here.key}`;
  const rev = here.from?.rev ?? 0;
  const work = sceneWork(gameId, scene);
  const head = { rev, doc: here.doc };
  /* A page that was loaded anew has only the steps the last one kept in the browser (issue 5230). */
  const draft = work.drawing ? undefined : draftDrawing(gameId, scene, head);
  if (draft) setSceneDrawing(gameId, scene, draft);
  else if (!work.drawing || (work.drawing.rev !== rev && isDrawingSaved(work)))
    setSceneDrawing(gameId, scene, { rev, saved: here.doc, history: historyOf(here.doc), sprites: {}, head });
  const { history, saved } = sceneWork(gameId, scene).drawing!;
  /* Steps of this scene that are not saved yet come back with it. */
  const shown = history.present !== saved ? here.doc : history.present;
  usePlaces.setState({ [gameId]: { here, scene, made: here.from !== undefined, shown, open: true } });
}

/** Shows the newest step in the game. One that it refuses is taken back. Answers whether the game has it. */
async function show(gameId: string, frame: Frame, doc: SceneDoc): Promise<boolean> {
  const place = placeOf(gameId);
  if (!place?.here || place.shown === doc) return false;
  const { shown } = place;
  const { key } = place.here;
  keep(gameId, { shown: doc, error: undefined });
  try {
    await frame.applyHere?.(doc, key);
    return true;
  } catch (error) {
    const now = placeOf(gameId);
    const drawing = drawingOf(gameId);
    if (now?.here?.key !== key || drawing?.history.present !== doc) return false;
    keep(gameId, { shown, error: error instanceof Error ? error.message.slice(0, 200) : undefined });
    const { past, future } = drawing.history;
    /* The refused step was a new one, or one that Undo came back to. */
    if (past.at(-1) === shown)
      setSceneDrawing(gameId, now.scene, { ...drawing, history: { ...undo(drawing.history), future } });
    else if (future[0] === shown) setSceneDrawing(gameId, now.scene, { ...drawing, history: redo(drawing.history) });
    return false;
  }
}

const making = new Map<string, Promise<void>>();
/** The longest Play waits for the place's save. */
const PLAY_WAIT_MS = 15_000;
/** The first change of a place that no scene was saved of makes one, with the game's values, for the players. */
async function make(gameId: string, client: QueryClient): Promise<void> {
  const place = placeOf(gameId);
  if (!place?.here) return;
  const { fields, key, doc } = place.here;
  const head = await newEditorScene(gameId);
  const { scene } = head.doc;
  startScene(gameId, place.scene, head);
  const isHere = () => placeOf(gameId)?.here?.key === key;
  if (isHere()) keep(gameId, { scene, made: true });
  try {
    if (!(await saveScene(gameId, scene))) throw new Error('not saved');
    await decideScene(gameId, scene, { fields, inPool: true });
  } catch (error) {
    /* The game finds no scene that is not in the pool: the steps go back to the place, where a reload finds them. */
    startScene(gameId, scene, { rev: 0, doc: { ...doc, scene: place.scene } });
    /* The game shows those steps already: they are not shown, and so saved, again at once. */
    const shown = sceneWork(gameId, place.scene).drawing?.history.present;
    if (isHere()) keep(gameId, { scene: place.scene, made: false, shown });
    throw error;
  }
  void client.invalidateQueries({ queryKey: sceneList(gameId).queryKey });
}

/** Saves the place as a scene, if anything in it was changed. */
export async function savePlace(gameId: string, client: QueryClient): Promise<void> {
  /* Also what is placed while the first save is out, once that one is in the pool (issue 5230). */
  /* Each waiter looks again: after a failed one, only the first of them makes the next. */
  while (making.has(gameId)) await making.get(gameId);
  const drawing = drawingOf(gameId);
  if (!drawing || isDrawingSaved({ drawing })) return;
  if (placeOf(gameId)!.made) {
    await saveScene(gameId, placeOf(gameId)!.scene);
    return;
  }
  const first = make(gameId, client)
    .catch(() => pushToast('Not saved'))
    .finally(() => making.delete(gameId));
  making.set(gameId, first);
  await first;
  if (placeOf(gameId)?.made) await saveScene(gameId, placeOf(gameId)!.scene);
}

/** Whether the running game's own place is what the open category changes. */
function useIsHere(): boolean {
  const { category, editor, scene } = useEditorShell();
  const onMap = useOpenMap((open) => open.map !== undefined);
  if (category?.canvas !== 'scene' || scene !== undefined || onMap) return false;
  /* An arena that is still closing covers the place. */
  return !editor.arena?.active && editor.frame?.supports?.('scene.here') === true;
}

/** Keeps the place and the running game alike, and saves it at Play and on leaving. For the canvas. */
export function useFollowPlace(): void {
  const { editor, gameId, playing } = useEditorShell();
  const { frame } = editor;
  const client = useQueryClient();
  const isOpen = useIsHere() && !playing && !editor.session.readOnly;
  useEffect(() => {
    if (!isOpen || !frame) return;
    const controller = new AbortController();
    void stand(gameId, frame, controller.signal);
    return () => {
      controller.abort();
      keep(gameId, { open: false });
      void savePlace(gameId, client);
    };
  }, [client, frame, gameId, isOpen]);
  const place = usePlaces((places) => places[gameId]);
  const drawing = useSceneWork(gameId, place?.scene ?? '').drawing;
  const present = drawing?.history.present;
  useEffect(() => {
    if (!isOpen || !frame || !present || !place?.open) return;
    void show(gameId, frame, present).then((shown) => {
      /* A step that the game took makes the scene; the later ones are saved with Play or on leaving. */
      if (shown && !placeOf(gameId)?.made) return savePlace(gameId, client);
    });
  }, [client, frame, gameId, isOpen, place?.open, present]);
}

/** Play waits for the place to be saved, so the game loads every piece (issue 5230). A failed save says "Not saved". */
export function usePlayAfterPlace(gameId: string, play: () => void): () => void {
  const client = useQueryClient();
  const waiting = useRef(false);
  return useCallback(() => {
    if (waiting.current) return;
    waiting.current = true;
    /* A save without an answer does not hold Play for ever; it goes on, and the browser keeps the steps. */
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>(
      (resolve) => (timer = setTimeout(() => resolve(pushToast('Not saved')), PLAY_WAIT_MS)),
    );
    void Promise.race([savePlace(gameId, client), late])
      .finally(() => {
        clearTimeout(timer);
        waiting.current = false;
      })
      .then(play);
  }, [client, gameId, play]);
}

/** The place on the canvas, with its pack: no piece goes on a cell that something outside the scene stands on. */
export type OpenPlace = { here: SceneHere; scene: string; doc: SceneDoc; pack: MapPack; error?: string };

/** The scene of the place on the canvas now. */
export const useOpenPlace = (gameId: string): string | undefined =>
  usePlaces((places) => (places[gameId]?.open && places[gameId].here ? places[gameId].scene : undefined));

export function usePlace(): { open?: OpenPlace; error?: string } | undefined {
  const { gameId } = useEditorShell();
  const isHere = useIsHere();
  const place = usePlaces((places) => places[gameId]);
  const doc = useSceneWork(gameId, place?.scene ?? '').drawing?.history.present;
  const { here, scene, error } = place ?? {};
  const open = useMemo(() => {
    const pack = doc && packFor(doc, {});
    if (!here || !pack || scene === undefined) return undefined;
    const taken = new Set(here.taken?.map(cellKey));
    const isTaken: MapPack['adapter']['isTaken'] = (cell) => taken.has(cellKey(cell));
    return { here, scene, doc, pack: { ...pack, adapter: { ...pack.adapter, isTaken } } };
  }, [doc, here, scene]);
  return isHere ? { open: open && { ...open, error }, error } : undefined;
}
