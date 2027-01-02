import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { createStore } from 'zustand/vanilla';

import {
  SCENE_MODEL_PACK_ADAPTER,
  type SceneDoc,
  type SceneFindings,
  type SceneHead,
  type SceneTrail,
} from '@ogm/contracts/browser';

import { refusal } from '../../../lib/api/client';
import { pushToast } from '../../../lib/notify/slice';
import { getEditorScene, saveEditorScene, type EditorScene } from '../api';
import { historyOf, record, type History } from '../map/edit';
import type { Sprites } from '../map/pack';
import { restoreSceneRevision, type ListedScene, type SceneDecision } from './scene-api';
import { keepDraft, onOtherAccount, readDraft } from './scene-draft';

/** A scene as it is drawn now: the revision its steps started from, the steps, and the pieces it can use. */
export type SceneDrawing = {
  rev: number;
  saved: SceneDoc;
  history: History;
  sprites: Sprites;
  head: SceneHead;
  /** The creator was told that somebody else changed the same pieces up to this revision. The next save replaces them. */
  replaces?: number;
};

/**
 * Unsaved work per scene, kept while the page lives: Play leaves edit mode and closes the map and the panel, and coming
 * back must find the work where it was (edit → play → edit, as in the Goblin Cellar proof of concept). `scene-draft.ts`
 * keeps the drawing for the next page.
 */
export type SceneWork = {
  drawing?: SceneDrawing;
  saving?: boolean;
  /** What the creator changed in the scene's settings. */
  settings?: Pick<SceneDecision, 'name' | 'fields' | 'inPool'>;
  /** The settings as they were listed when the creator began to change them. */
  settingsFrom?: ListedScene;
  /** Why the game's own check refuses the scene as it opened it last, with settings that may not be saved yet. */
  refused?: string;
  /** What the game found in the drawing when it last looked, and the drawing it looked at. */
  found?: SceneFindings & { doc: SceneDoc };
  /** The way through it at the last try. The first change to the drawing ends it, for Undo too. */
  trail?: SceneTrail['points'];
  /** The scene as it was listed when the creator deleted it. It can still come back. */
  deleted?: ListedScene;
};

const none: SceneWork = {};
const works = createStore<Record<string, SceneWork | undefined>>()(() => ({}));
const keyOf = (gameId: string, scene: string) => `${gameId}/${scene}`;
const workAt = (key: string) => works.getState()[key] ?? none;
function change(key: string, next: SceneWork): void {
  works.setState({ [key]: { ...workAt(key), ...next } });
  if (!next.drawing) return;
  const { rev, saved, history } = next.drawing;
  keepDraft(key, isDrawingSaved(next) ? undefined : { rev, saved, present: history.present });
}
onOtherAccount(() => works.setState({}, true));

export const sceneWork = (gameId: string, scene: string): SceneWork => workAt(keyOf(gameId, scene));
/** Called after any change to the work on a scene. */
export const watchSceneWork = (listener: () => void): (() => void) => works.subscribe(listener);
/** The unsaved steps of a scene that the last page kept in the browser, from the revision they started on. */
export function draftDrawing(gameId: string, scene: string, head: SceneHead): SceneDrawing | undefined {
  const draft = readDraft(keyOf(gameId, scene), head.doc.schemaVersion);
  return (
    draft && {
      rev: draft.rev,
      saved: draft.saved,
      history: record(historyOf(draft.saved), draft.present),
      sprites: {},
      head,
    }
  );
}
export const useSceneWork = (gameId: string, scene: string): SceneWork =>
  useStore(works, (all) => all[keyOf(gameId, scene)] ?? none);
export function setSceneDrawing(gameId: string, scene: string, drawing: SceneDrawing): void {
  const isSame = drawing.history.present === sceneWork(gameId, scene).drawing?.history.present;
  change(keyOf(gameId, scene), isSame ? { drawing } : { drawing, trail: undefined });
}
/** The first save of a scene writes its steps anew. They stand for the same ones, also as the chat's Undo knows them. */
const rewritten = new WeakMap<readonly SceneDoc[], readonly SceneDoc[]>();
export const sameSteps = (past: readonly SceneDoc[]): readonly SceneDoc[] => rewritten.get(past) ?? past;
/** A drawing that began before its scene did goes on in that scene, with its steps. */
export function startScene(gameId: string, from: string, { rev, doc }: SceneHead): void {
  const before = keyOf(gameId, from);
  const { drawing } = workAt(before);
  if (!drawing) return;
  const named = (step: SceneDoc): SceneDoc => ({ ...step, game: doc.game, scene: doc.scene });
  const { past, present, future } = drawing.history;
  const history = { past: past.map(named), present: named(present), future: future.map(named) };
  rewritten.set(history.past, sameSteps(past));
  change(keyOf(gameId, doc.scene), { drawing: { ...drawing, rev, saved: doc, head: { rev, doc }, history } });
  keepDraft(before, undefined);
  works.setState({ [before]: undefined });
}
export const setSceneSettings = (gameId: string, scene: string, settings: SceneWork['settings'], from?: ListedScene) =>
  change(keyOf(gameId, scene), { settings, settingsFrom: from });
export const setSceneRefused = (gameId: string, scene: string, refused: string | undefined) =>
  change(keyOf(gameId, scene), { refused });
export const setSceneFound = (gameId: string, scene: string, found: SceneWork['found']) =>
  change(keyOf(gameId, scene), { found });
export const setSceneTrail = (gameId: string, scene: string, trail: SceneWork['trail']) =>
  change(keyOf(gameId, scene), { trail });
export const setSceneDeleted = (gameId: string, scene: string, deleted: ListedScene | undefined) =>
  change(keyOf(gameId, scene), { deleted });
export const useDeletedScenes = (gameId: string): readonly ListedScene[] =>
  useStore(
    works,
    useShallow((all) =>
      Object.entries(all).flatMap(([key, work]) => (key.startsWith(`${gameId}/`) && work?.deleted) || []),
    ),
  );

export const isDrawingSaved = ({ drawing }: SceneWork) => !drawing || drawing.history.present === drawing.saved;

/** The editor that has a scene open: it shows the newest saved head in the game, and holds Play while a save is out. */
export type SceneWatcher = { onHead(head: SceneHead): void; onSaving(saving: boolean): void };
const watchers = new Map<string, Set<SceneWatcher>>();

export function watchScene(gameId: string, scene: string, watcher: SceneWatcher): () => void {
  const key = keyOf(gameId, scene);
  const watching = watchers.get(key) ?? new Set();
  watchers.set(key, watching.add(watcher));
  return () => void watching.delete(watcher);
}

const reopening = new Map<string, ReturnType<typeof setTimeout>>();
/** A scene that is about to play must not be opened over. */
export function holdReopening(gameId: string, scene: string): void {
  clearTimeout(reopening.get(keyOf(gameId, scene)));
}

/** Reopens the scene once the creator stops changing its settings: a slider passes many values on its way. */
export function reopenSoon(gameId: string, scene: string): void {
  holdReopening(gameId, scene);
  reopening.set(
    keyOf(gameId, scene),
    setTimeout(() => reopenScene(gameId, scene), 400),
  );
}

/** Opens the scene's saved head in the game again, after something beside its drawing changed. */
export function reopenScene(gameId: string, scene: string): void {
  holdReopening(gameId, scene);
  const key = keyOf(gameId, scene);
  const head = workAt(key).drawing?.head;
  if (head) for (const watcher of watchers.get(key) ?? []) watcher.onHead({ ...head });
}

/* One read or save of a scene at a time: a save never starts from a revision that is being replaced. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(key: string, task: () => Promise<T>): Promise<T> {
  const before = turns.get(key);
  const turn = before ? before.then(task, task) : task();
  turns.set(key, turn);
  const end = () => {
    if (turns.get(key) === turn) turns.delete(key);
  };
  turn.then(end, end);
  return turn;
}

export function sceneSprites(opened: EditorScene, packAdapter: string): Sprites {
  const sprites: Sprites = { ...opened.sprites };
  for (const [id, model] of Object.entries(opened.models ?? {})) {
    if (packAdapter === SCENE_MODEL_PACK_ADAPTER || !sprites[id]) sprites[id] = { facings: {}, model };
  }
  return sprites;
}

/** Reads the newest head. The steps stay while they are unsaved or the head is still theirs; otherwise the head (perhaps an agent's newer revision) is what opens. */
export function readScene(gameId: string, scene: string, signal?: AbortSignal): Promise<SceneHead> {
  const key = keyOf(gameId, scene);
  return inTurn(key, async () => {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(15_000);
    const opened = await getEditorScene(gameId, scene, signal ? AbortSignal.any([signal, timeout]) : timeout);
    signal?.throwIfAborted();
    const { rev, doc } = opened;
    const head = { rev, doc };
    const { drawing } = workAt(key);
    /* A page that was loaded anew has only the draft of the last one. Undo takes its steps back, as one. */
    const draft = drawing ? undefined : readDraft(key, doc.schemaVersion);
    /* Undo still has its steps after Play, unless somebody else saved the scene meanwhile. */
    const kept =
      drawing && (drawing.rev === rev || !isDrawingSaved({ drawing }))
        ? drawing
        : draft
          ? { rev: draft.rev, saved: draft.saved, history: record(historyOf(draft.saved), draft.present) }
          : { rev, saved: doc, history: historyOf(doc) };
    change(key, {
      drawing: { ...kept, head, sprites: sceneSprites(opened, kept.history.present.packAdapter) },
      ...(kept === drawing ? {} : { trail: undefined }),
    });
    return head;
  });
}

/** Saves the drawing, if it has unsaved steps. False when it couldn't: the steps stay and the creator is told. */
export function saveScene(gameId: string, scene: string): Promise<boolean> {
  const key = keyOf(gameId, scene);
  return inTurn(key, async () => {
    const { drawing } = workAt(key);
    if (!drawing || isDrawingSaved({ drawing })) return true;
    const doc = drawing.history.present;
    const told = [...(watchers.get(key) ?? [])];
    change(key, { saving: true });
    for (const watcher of told) watcher.onSaving(true);
    try {
      const {
        rev,
        doc: saved,
        saved: isNew,
      } = await saveEditorScene(gameId, scene, {
        baseRev: drawing.rev,
        doc,
        label: 'Map maker',
        ...(drawing.replaces === undefined ? {} : { replaces: drawing.replaces }),
      });
      const head = { rev, doc: saved };
      /* Steps made while the save was out stay on top of it. */
      const latest = workAt(key).drawing ?? drawing;
      const hasSteps = latest.history.present !== doc;
      /* Somebody else's pieces came with it. A step from before them, saved on top of them, would take them away. */
      const isMerged = rev > drawing.rev + (isNew ? 1 : 0);
      if (hasSteps && isMerged) change(key, { drawing: { ...latest, head } });
      else {
        /* The head comes back with the creator's units locked. */
        const history = hasSteps ? latest.history : isMerged ? historyOf(saved) : { ...latest.history, present: saved };
        change(key, { drawing: { ...latest, rev, saved, head, history, replaces: undefined } });
      }
      for (const watcher of told) if (watchers.get(key)?.has(watcher)) watcher.onHead(head);
      return true;
    } catch (error) {
      const changed = refusal(error, 'scene_changed');
      if (changed) change(key, { drawing: { ...(workAt(key).drawing ?? drawing), replaces: Number(changed.rev) } });
      pushToast(
        changed ? 'Not saved: someone else changed the same pieces. Save again to replace theirs.' : 'Not saved',
      );
      return false;
    } finally {
      change(key, { saving: false });
      for (const watcher of told) watcher.onSaving(false);
    }
  });
}

/** Puts a scene back as it was at `rev`. Unsaved steps are saved first, so they are in its history too. */
export async function goBackToRevision(gameId: string, scene: string, rev: number): Promise<boolean> {
  if (!(await saveScene(gameId, scene))) return false;
  await restoreSceneRevision(gameId, scene, rev);
  await readScene(gameId, scene);
  reopenScene(gameId, scene);
  return true;
}
