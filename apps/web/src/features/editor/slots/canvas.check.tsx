import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import type { SceneDoc, SceneFields } from '@ogm/contracts/browser';

import { scenesChip, sceneOpening } from '../scenes/open-in-game';
import { sceneList } from '../scenes/scene-api';
import { isEmptyScene } from '../scenes/scene-note';
import { sceneWork, setSceneFound, useSceneWork } from '../scenes/scene-work';
import { useEditorShell } from '../shell';

/** After the last change, so that a stroke over many cells is one question. */
const QUIET_MS = 400;

/**
 * Has the game look at the open scene after each change, and keeps what it found for the map and the list. It gets one
 * question at a time, and an answer about an older drawing is dropped. A build that can't look is never asked.
 */
export default function SceneCheck() {
  const { gameId, playing, editor, scene } = useEditorShell();
  const check = editor.frame?.supports?.('scene.check') ? editor.frame.checkScene : undefined;
  const open = !playing && check !== undefined ? scene : undefined;
  const { drawing, settings } = useSceneWork(gameId, open ?? '');
  const list = useQuery({ ...sceneList(gameId), enabled: open !== undefined });
  const listed = list.data?.find(({ id }) => id === open);
  const chip = scenesChip(editor.manifest.editorCategories);
  const doc = open === undefined ? undefined : drawing?.history.present;
  /* As in the list, nothing is wrong with a scene only just started until it should be in the pool. */
  const plain = doc !== undefined && isEmptyScene(doc) && !(settings?.inPool ?? listed?.inPool);
  /* Settings that only got a new name or a place in the pool are no other question. */
  const fields =
    doc && !list.isPending && !plain
      ? JSON.stringify(sceneOpening({ rev: 0, doc }, chip, listed, { settings }).fields ?? {})
      : undefined;

  const asking = useRef(false);
  const ask = useRef<() => void>(undefined);
  useEffect(() => {
    if (!check || !doc || fields === undefined || open === undefined) return;
    let current = true;
    const look = () => {
      if (!current) return;
      /* The answer that is still out asks for this one when it comes. */
      if (asking.current) return void (ask.current = look);
      asking.current = true;
      void answerOf(check, doc, JSON.parse(fields) as SceneFields).then((found) => {
        asking.current = false;
        if (current) setSceneFound(gameId, open, found && { ...found, doc });
        const next = ask.current;
        ask.current = undefined;
        next?.();
      });
    };
    const timer = setTimeout(look, QUIET_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [check, doc, fields, gameId, open]);
  /* A scene that is closed or played is looked at anew when it opens. */
  useEffect(() => {
    if (open === undefined || plain) return;
    return () => {
      if (sceneWork(gameId, open).found) setSceneFound(gameId, open, undefined);
    };
  }, [gameId, open, plain]);
  return null;
}

/** Undefined where the game does not say: then nothing is known about the drawing. */
const answerOf = async (
  check: NonNullable<NonNullable<ReturnType<typeof useEditorShell>['editor']['frame']>['checkScene']>,
  doc: SceneDoc,
  fields: SceneFields,
) => {
  try {
    return await check(doc, fields);
  } catch {
    return undefined;
  }
};
