import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import {
  acquireLease,
  getDesignSnapshot,
  heartbeatLease,
  NO_BUILD_ID,
  releaseLease,
  type DesignSnapshot,
  type ScenerySource,
} from './api';
import { designApi } from './design-api';
import { firstScenery } from './first-scenery';
import type { GameFrameController } from './frame';
import { showDesign } from './frame-designs';
import { keepEdits, leftEdits } from './kept-edits';
import { LeaseController } from './lease';
import { bootstrapScenery } from './scenery-bootstrap';
import { editorSfx } from './sfx';
import { createEditorSession, type EditorSessionState } from './session';
import { connectTransactionStream } from './stream';
import { soon } from './unsent-edits';

type Adoption = { gameId: string; branch: string; snapshot: DesignSnapshot };
type Options = {
  gameId: string;
  branch: string;
  mode: 'play' | 'edit';
  role?: string;
  activeSnapshot?: DesignSnapshot;
  requestOnlySnapshot?: DesignSnapshot;
  previewOnly?: boolean;
  source?: ScenerySource;
  frameRef: RefObject<GameFrameController | undefined>;
  /** Holds the session that runs. */
  editing: RefObject<StoreApi<EditorSessionState> | undefined>;
  setAdopted: Dispatch<SetStateAction<Adoption | undefined>>;
};

export function useEditorSession({
  gameId,
  branch,
  mode,
  role,
  activeSnapshot,
  requestOnlySnapshot,
  previewOnly = false,
  source,
  frameRef,
  editing,
  setAdopted,
}: Options) {
  const [sessionStore, setSessionStore] = useState<StoreApi<EditorSessionState>>();
  const [sessionView, setSessionView] = useState<EditorSessionState>();
  const [editStartup, setEditStartup] = useState<EditorSessionState['saved']>();
  /** The session before is done. */
  const left = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (mode === 'edit' && role !== 'peer' && requestOnlySnapshot && gameId !== '') {
      let active = true;
      setEditStartup(undefined);
      void (async () => {
        const intent = source ? await bootstrapScenery(requestOnlySnapshot.doc, source.scene) : undefined;
        if (!active) return;
        const initial = intent ? { ...requestOnlySnapshot, doc: intent.doc } : requestOnlySnapshot;
        if (source) frameRef.current?.applyDesign(initial.rev, initial.doc, []);
        const editor = createSession(gameId, branch, 'preview', null, initial, frameRef, previewOnly, () => active);
        if (!previewOnly) editor.setState({ readOnly: true });
        setSessionStore(editor);
      })().catch(() => {
        if (active) setEditStartup('not-saved');
      });
      return () => {
        active = false;
        setSessionStore(undefined);
      };
    }
    if (
      mode !== 'edit' ||
      role === 'peer' ||
      activeSnapshot === undefined ||
      gameId === '' ||
      (activeSnapshot.buildId === NO_BUILD_ID && source === undefined)
    ) {
      setSessionStore(undefined);
      setEditStartup(undefined);
      return;
    }
    setEditStartup('saving');
    const snapshot = activeSnapshot;
    const sessionId = globalThis.crypto.randomUUID();
    let active = true;
    let stream: ReturnType<typeof connectTransactionStream> | undefined;
    let editor: StoreApi<EditorSessionState> | undefined;
    const lease = new LeaseController({
      api: {
        acquire: async () => {
          /* Its last edits need its lease. Without an answer they come with this session. */
          await soon(left.current);
          return acquireLease(gameId, branch, sessionId);
        },
        heartbeat: (token, signal) => heartbeatLease(gameId, branch, sessionId, token, signal),
        release: (token) => releaseLease(gameId, branch, sessionId, token),
      },
      onLost: (holder) => {
        if (editor === undefined) {
          if (active) setEditStartup('read-only');
        } else {
          void editor.getState().loseLease(holder);
        }
      },
      onError: () => {
        if (active) setEditStartup(editor === undefined ? 'not-saved' : 'retrying');
      },
      onRecovered: () => {
        if (active && editor !== undefined) setEditStartup(undefined);
      },
    });

    void lease
      .start()
      .then(async (result) => {
        if (!active) {
          await lease.stop();
          return;
        }
        if (!result.ok) return;
        const { token } = result.lease;
        let initial =
          snapshot.buildId === NO_BUILD_ID ? await firstScenery(gameId, branch, source!, sessionId, token) : snapshot;
        if (initial !== snapshot && initial.buildId !== NO_BUILD_ID) {
          if (active) setAdopted({ gameId, branch, snapshot: initial });
          return;
        }
        const api = designApi(gameId, branch, lease);
        /* Without an answer they stay on the device for the next time. */
        const kept = await leftEdits(`${gameId}/${branch}`, token, initial.buildId, api).catch(() => undefined);
        if (!active) return;
        if (kept) initial = kept.snapshot;
        frameRef.current?.applyDesign(initial.rev, initial.doc, []);
        editor = createSession(gameId, branch, sessionId, lease, initial, frameRef, false, () => active);
        if (kept) editor.getState().resume(kept);
        setSessionStore(editor);
        setEditStartup(undefined);
        stream = connectTransactionStream({
          gameId,
          branch,
          after: initial.rev,
          receive: (transaction) => editor?.getState().receive(transaction),
        });
      })
      .catch(() => {
        if (active) setEditStartup('not-saved');
        void lease.stop();
      });

    return () => {
      active = false;
      stream?.close();
      left.current = Promise.resolve(editor?.getState().leave());
      void left.current.then(() => lease.stop());
      setSessionStore(undefined);
    };
  }, [activeSnapshot, requestOnlySnapshot, previewOnly, branch, gameId, mode, role, source, frameRef, setAdopted]);

  useEffect(() => {
    editing.current = sessionStore;
    setSessionView(sessionStore?.getState());
    return sessionStore?.subscribe((state) => setSessionView(state));
  }, [editing, sessionStore]);

  return { sessionStore, sessionView, editStartup };
}

function createSession(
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
