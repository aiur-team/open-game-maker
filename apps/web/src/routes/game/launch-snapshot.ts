import { useRef, type RefObject } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { DesignSnapshot } from '../../features/editor/api';
import type { EditorSessionState } from '../../features/editor/session';

const isSameBuild = (one: DesignSnapshot | undefined, other: DesignSnapshot | undefined) =>
  one?.buildId === other?.buildId &&
  one?.branchId === other?.branchId &&
  one?.wasmRuntime === other?.wasmRuntime &&
  'legacy' in (one ?? {}) === 'legacy' in (other ?? {});

/**
 * The design to launch the game with. Another one starts the game and the editing session again, and the session's
 * unsaved edits would be lost. So while one runs, a newer design of the same build does not count: the session follows
 * the design itself. Another build waits until every edit is saved.
 *
 * The second value is for the running session.
 */
export function useStableLaunchSnapshot(
  scope: string,
  snapshot: DesignSnapshot | undefined,
  isEditing: boolean,
): [DesignSnapshot | undefined, RefObject<StoreApi<EditorSessionState> | undefined>] {
  const editing = useRef<StoreApi<EditorSessionState>>(undefined);
  const stable = useRef({ scope, snapshot, launched: snapshot });
  const last = stable.current;
  const isSameScope = last.scope === scope;
  if (
    !isSameScope ||
    !isSameBuild(last.snapshot, snapshot) ||
    last.snapshot?.rev !== snapshot?.rev ||
    last.snapshot?.doc !== snapshot?.doc
  ) {
    const session = isEditing && isSameScope && snapshot ? editing.current?.getState() : undefined;
    const keeps = session !== undefined && !session.readOnly && !session.ephemeral;
    if (!keeps) stable.current = { scope, snapshot, launched: snapshot };
    else if (isSameBuild(last.launched, snapshot)) stable.current = { ...last, snapshot };
    else if (!isUnsaved(session)) stable.current = { scope, snapshot, launched: snapshot };
  }
  return [stable.current.launched, editing];
}

export const isUnsaved = ({ saved }: Pick<EditorSessionState, 'saved'>) => saved === 'saving' || saved === 'retrying';

/**
 * What a restarted game opens with: the creator's design once it is newer than the one the page loaded, or still being
 * saved. A game that refused that one would refuse it again after they took the change back.
 */
export function restartSnapshot(
  loaded: DesignSnapshot | undefined,
  session: Pick<EditorSessionState, 'doc' | 'headRev' | 'buildId' | 'ephemeral' | 'saved'> | false | undefined,
): DesignSnapshot | undefined {
  if (!loaded || !session || session.ephemeral || session.buildId !== loaded.buildId) return loaded;
  const newer = isUnsaved(session) ? session.headRev >= loaded.rev : session.headRev > loaded.rev;
  return newer ? { ...loaded, rev: session.headRev, doc: session.doc } : loaded;
}
