import type { RefObject } from 'react';
import type { StoreApi } from 'zustand/vanilla';

import { getDesignSnapshot, type DesignSnapshot, type ScenerySource } from './api';
import { designApi } from './design-api';
import type { GameFrameController } from './frame';
import { showDesign } from './frame-designs';
import { keepEdits } from './kept-edits';
import type { LeaseController } from './lease';
import { bootstrapScenery } from './scenery-bootstrap';
import { createEditorSession, type EditorSessionState } from './session';
import { editorSfx } from './sfx';

/** A linked build, a preview or a scene file: tried here and never saved. Returns what closes it. */
export function openPreview(
  {
    gameId,
    branch,
    snapshot,
    previewOnly,
    source,
    frameRef,
  }: {
    gameId: string;
    branch: string;
    snapshot: DesignSnapshot;
    previewOnly: boolean;
    source?: ScenerySource;
    frameRef: RefObject<GameFrameController | undefined>;
  },
  show: (session: StoreApi<EditorSessionState>) => void,
  fail: () => void,
) {
  let active = true;
  void (async () => {
    const intent = source ? await bootstrapScenery(snapshot.doc, source.scene) : undefined;
    if (!active) return;
    const initial = intent ? { ...snapshot, doc: intent.doc } : snapshot;
    if (source) frameRef.current?.applyDesign(initial.rev, initial.doc, []);
    const editor = createSession(gameId, branch, 'preview', null, initial, frameRef, previewOnly, () => active);
    if (!previewOnly) editor.setState({ readOnly: true });
    show(editor);
  })().catch(() => {
    if (active) fail();
  });
  return () => void (active = false);
}

/** The design as the page loaded it, for somebody who cannot edit it now. */
export function viewOnly(
  gameId: string,
  branch: string,
  snapshot: DesignSnapshot,
  frameRef: RefObject<GameFrameController | undefined>,
  saved: 'read-only' | 'not-saved',
  error?: string,
) {
  const viewer = createSession(gameId, branch, 'view', null, snapshot, frameRef);
  viewer.setState({ readOnly: true, saved, error });
  return viewer;
}

/** The editor's session of a game on the page, saved under its lease, or only here without one. */
export function createSession(
  gameId: string,
  branch: string,
  sessionId: string,
  lease: LeaseController | null,
  snapshot: DesignSnapshot,
  frameRef: RefObject<GameFrameController | undefined>,
  previewOnly = false,
  isActive?: () => boolean,
) {
  let previewRev = snapshot.rev;
  return createEditorSession({
    sessionId,
    leaseToken: lease?.token ?? 0,
    snapshot,
    ephemeral: previewOnly,
    /* A session with a lease ends when it has left, and saves what it still can. */
    isActive: lease ? undefined : isActive,
    keep: lease?.token === undefined ? undefined : keepEdits(`${gameId}/${branch}`, lease.token),
    api: lease
      ? designApi(gameId, branch, lease)
      : {
          postTransaction: async () => ({ ok: true, rev: ++previewRev }),
          getSnapshot: (signal) => getDesignSnapshot(gameId, branch, signal),
        },
    applyDesign: (doc, patches, rev, refused) => {
      if (isActive?.() !== false) showDesign(frameRef.current, rev, doc, patches, refused);
    },
    sound: editorSfx,
  });
}
