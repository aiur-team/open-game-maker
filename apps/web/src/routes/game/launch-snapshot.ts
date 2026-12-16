import { useRef } from 'react';
import type { DesignSnapshot } from '../../features/editor/api';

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
