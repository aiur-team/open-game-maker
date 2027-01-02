import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import {
  acquireLease,
  heartbeatLease,
  NO_BUILD_ID,
  releaseLease,
  type DesignSnapshot,
  type ScenerySource,
} from './api';
import { designApi } from './design-api';
import { firstScenery } from './first-scenery';
import type { GameFrameController } from './frame';
import { leftEdits } from './kept-edits';
import { LeaseController, lostTo } from './lease';
import { createSession, openPreview, viewOnly } from './page-session';
import type { EditorSessionState } from './session';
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
    setEditStartup(undefined);
    if (mode === 'edit' && role !== 'peer' && requestOnlySnapshot && gameId !== '') {
      const opening = { gameId, branch, snapshot: requestOnlySnapshot, previewOnly, source, frameRef };
      const close = openPreview(opening, setSessionStore, () => setEditStartup('not-saved'));
      return () => {
        close();
        setSessionStore(undefined);
      };
    }
    if (mode === 'edit' && role === 'peer' && activeSnapshot && activeSnapshot.buildId !== NO_BUILD_ID) {
      /* The host has the game in hand. The others see its editor. */
      setSessionStore(viewOnly(gameId, branch, activeSnapshot, frameRef, 'read-only'));
      return () => setSessionStore(undefined);
    }
    if (
      mode !== 'edit' ||
      role === 'peer' ||
      activeSnapshot === undefined ||
      gameId === '' ||
      (activeSnapshot.buildId === NO_BUILD_ID && source === undefined)
    ) {
      setSessionStore(undefined);
      return;
    }
    setEditStartup('saving');
    const snapshot = activeSnapshot;
    const sessionId = globalThis.crypto.randomUUID();
    let active = true;
    let stream: ReturnType<typeof connectTransactionStream> | undefined;
    let editor: StoreApi<EditorSessionState> | undefined;
    let viewer: StoreApi<EditorSessionState> | undefined;
    /* The tools show and are off, with the reason, until there is a lease. */
    const showOnly = (saved: 'read-only' | 'not-saved', error?: string) => {
      if (!active) return;
      setEditStartup(saved);
      if (viewer || editor || snapshot.buildId === NO_BUILD_ID) return;
      viewer = viewOnly(gameId, branch, snapshot, frameRef, saved, error);
      setSessionStore(viewer);
    };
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
        if (editor === undefined) showOnly('read-only', lostTo(holder));
        else void editor.getState().loseLease(holder);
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
        if (!result.ok) return showOnly('not-saved');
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
        showOnly('not-saved');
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
