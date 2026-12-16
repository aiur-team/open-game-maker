import { useCallback, useEffect, useRef, useState } from 'react';

type Branch = { id: string; name: string };
const key = (gameId: string) => `ogm.save-main-branch.${gameId}`;
const BRANCH_LOOKUP_TIMEOUT_MS = 10_000;

/** Isolated frames do not consume player saves and must not restart when their scope changes. */
export function frameSaveScope<T>(
  isolated: boolean,
  branch: string | undefined,
  unavailable: boolean,
  saves: T | undefined,
): { branch: string | undefined; unavailable: boolean; saves: T | undefined } {
  return isolated ? { branch: undefined, unavailable: false, saves: undefined } : { branch, unavailable, saves };
}

/** Preserve a no-save game's running session even if its branch lookup later recovers. */
export function playSaveScope(
  branch: string | undefined,
  unavailable: boolean,
  saves: boolean | undefined,
  relevant: boolean,
): { pending: boolean; freeze: boolean } {
  if (!relevant || branch !== undefined) return { pending: false, freeze: false };
  return { pending: saves !== false && !unavailable, freeze: saves === false || unavailable };
}

/** Persist only an API-verified main ID, so either URL spelling has the same offline outbox. */
export function rememberMainSaveBranch(gameId: string, branches: readonly Branch[] | undefined): void {
  const main = branches?.find((branch) => branch.name === 'main');
  if (!main || main.id === 'main') return;
  try {
    localStorage.setItem(key(gameId), main.id);
  } catch {
    // The current online session can still use the verified branch list.
  }
}

export function saveBranchScope(
  gameId: string,
  branch: string,
  branches: readonly Branch[] | undefined,
): string | undefined {
  if (branch === 'main') return 'main';
  const main = branches?.find((candidate) => candidate.name === 'main');
  let mainId = main?.id !== 'main' ? main?.id : undefined;
  if (!mainId) {
    try {
      mainId = localStorage.getItem(key(gameId)) ?? undefined;
    } catch {
      // Fail closed when the branch cannot be identified safely.
    }
  }
  if (mainId) return branch === mainId ? 'main' : branch;
  if (branches?.some((candidate) => candidate.id === branch && candidate.name !== 'main')) return branch;
  return undefined;
}

/** A session that began without a safe scope remains isolated until an explicit restart. */
export function useSaveBranchScope(options: {
  gameId: string;
  userId: string | undefined;
  branch: string | undefined;
  canInspect: boolean;
  branches: readonly Branch[] | undefined;
  isError: boolean;
}): { branch: string | undefined; unavailable: boolean; freeze: () => void; reset: () => void } {
  const { gameId, userId, branch, canInspect, branches, isError } = options;
  const key = JSON.stringify([gameId, userId, branch]);
  const frozen = useRef<string | undefined>(undefined);
  const [timedOutKey, setTimedOutKey] = useState<string>();
  if (frozen.current !== key) frozen.current = undefined;
  const selectedBranch = canInspect ? branch : 'main';
  const scope =
    selectedBranch === undefined || frozen.current === key
      ? undefined
      : saveBranchScope(gameId, selectedBranch, branches);
  const unavailable =
    selectedBranch === undefined ||
    frozen.current === key ||
    (scope === undefined && (isError || branches !== undefined || timedOutKey === key));
  useEffect(() => rememberMainSaveBranch(gameId, branches), [gameId, branches]);
  useEffect(() => {
    if (selectedBranch === undefined || scope !== undefined || isError || branches !== undefined) return;
    const timer = setTimeout(() => setTimedOutKey(key), BRANCH_LOOKUP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [key, selectedBranch, scope, isError, branches]);
  const freeze = useCallback(() => {
    frozen.current = key;
  }, [key]);
  const reset = useCallback(() => {
    frozen.current = undefined;
  }, []);
  return { branch: scope, unavailable, freeze, reset };
}
