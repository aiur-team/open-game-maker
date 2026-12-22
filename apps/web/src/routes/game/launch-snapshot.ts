import { useRef } from 'react';
import type { DesignSnapshot } from '../../features/editor/api';
import type { EditorSessionState } from '../../features/editor/session';

export function useStableLaunchSnapshot(
  scope: string,
  snapshot: DesignSnapshot | undefined,
): DesignSnapshot | undefined {
  const stable = useRef({ scope, snapshot });
  const previous = stable.current.snapshot;
  if (
    stable.current.scope !== scope ||
    previous?.buildId !== snapshot?.buildId ||
    previous?.branchId !== snapshot?.branchId ||
    previous?.rev !== snapshot?.rev ||
    previous?.doc !== snapshot?.doc ||
    previous?.wasmRuntime !== snapshot?.wasmRuntime ||
    'legacy' in (previous ?? {}) !== 'legacy' in (snapshot ?? {})
  )
    stable.current = { scope, snapshot };
  return stable.current.snapshot;
}

/**
 * What a restarted game opens with: the creator's design once it is newer than the one the page loaded, or still being
 * saved. A game that refused that one would refuse it again after they took the change back.
 */
export function restartSnapshot(
  loaded: DesignSnapshot | undefined,
  session: Pick<EditorSessionState, 'doc' | 'headRev' | 'buildId' | 'ephemeral' | 'saved'> | false | undefined,
): DesignSnapshot | undefined {
  if (!loaded || !session || session.ephemeral || session.buildId !== loaded.buildId) return loaded;
  const saving = session.saved === 'saving' || session.saved === 'retrying';
  const newer = saving ? session.headRev >= loaded.rev : session.headRev > loaded.rev;
  return newer ? { ...loaded, rev: session.headRev, doc: session.doc } : loaded;
}
