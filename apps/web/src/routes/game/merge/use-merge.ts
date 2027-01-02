import { useQuery } from '@tanstack/react-query';
import { useEffect, useReducer, useRef, useState } from 'react';

import type { MergePlan } from '@ogm/contracts/browser';

import { acquireLease, getDesignSnapshot, listJobs, releaseLease } from '../../../features/editor/api';
import { ApiError, refusal } from '../../../lib/api/client';
import {
  abandonMerge,
  landMerge,
  previewMerge,
  resolveAllMergeConflicts,
  resolveMergeConflict,
  startMerge,
  useMergePlan,
  type MergePreview,
} from './api';
import { offerRefusal } from './offer-refusal';
import {
  allMine,
  canLand,
  canPreview,
  initialResolutions,
  isOffer,
  keptResolutions,
  reduceResolutions,
  withOffer,
  type ConflictResolution,
  type ResolutionMap,
} from './resolution';

export type MergeAddress = { target: string; source?: string; plan?: string };

/** Starts a merge of `source` into `target` once, unless there is a plan already. */
export function useStartedMerge(
  gameId: string,
  { target, source, plan }: MergeAddress,
  onStarted: (id: string) => void,
) {
  const starting = useRef(false);
  const started = useRef(onStarted);
  started.current = onStarted;
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (plan !== undefined || !source || starting.current) return;
    starting.current = true;
    startMerge(gameId, target, source)
      .then(({ id }) => started.current(id))
      .catch((reason: unknown) => setError(mergeErrorMessage(reason)))
      .finally(() => {
        starting.current = false;
      });
  }, [gameId, target, source, plan, attempt]);
  return {
    error,
    retry: () => {
      setError(undefined);
      setAttempt((count) => count + 1);
    },
  };
}

/** The two designs of a merge: the version it goes into, and the one that comes in. */
function useMergeSides(gameId: string, plan: ReturnType<typeof useMergePlan>['data']) {
  const enabled = plan !== undefined && plan.conflicts.length > 0;
  const offer = plan !== undefined && isOffer(plan, gameId);
  const target = useQuery({
    queryKey: ['game', gameId, 'merge-snapshot', plan?.targetBranchId],
    queryFn: () => getDesignSnapshot(gameId, plan!.targetBranchId),
    enabled,
  });
  const source = useQuery({
    queryKey: ['game', gameId, 'merge-snapshot', plan?.sourceBranchId, offer ? plan?.id : null],
    queryFn: async () => {
      if (!offer) return getDesignSnapshot(gameId, plan!.sourceBranchId);
      const snapshot = await getDesignSnapshot(gameId, plan!.targetBranchId);
      return { ...snapshot, doc: withOffer(snapshot.doc, plan!) };
    },
    enabled,
  });
  return {
    target: target.data,
    source: source.data,
    failed: enabled && (target.isError || source.isError),
    retry: () => void Promise.all([target.refetch(), source.refetch()]),
  };
}

type Work = 'landing' | 'preview' | 'abandoning' | 'restarting';

/** A merge plan with its choices, and what can be done with it. */
export function useMerge(gameId: string, target: string, planId: string) {
  const query = useMergePlan(gameId, target, planId);
  const plan = query.data;
  const sides = useMergeSides(gameId, plan);
  const codeJobId = typeof plan?.code === 'object' ? plan.code.conflictJobId : undefined;
  const jobs = useQuery({
    queryKey: ['game-jobs', gameId],
    queryFn: () => listJobs(gameId),
    enabled: codeJobId !== undefined,
  });
  const [resolutions, dispatch] = useReducer(reduceResolutions, {});
  const [saving, setSaving] = useState(0);
  const [work, setWork] = useState<Work>();
  const [preview, setPreview] = useState<MergePreview>();
  const [error, setError] = useState<string>();
  const [outdated, setOutdated] = useState(false);

  useEffect(() => {
    if (plan) dispatch({ type: 'replace', resolutions: initialResolutions(plan.conflicts) });
  }, [plan]);

  const failed = async (reason: unknown) => {
    /* Only the copy that sent an offer can send it again. */
    const moved = MOVED.find(([code]) => refusal(reason, code) && plan && !isOffer(plan, gameId));
    if (moved) setOutdated(true);
    setError(moved?.[1] ?? mergeErrorMessage(reason));
    await query.refetch();
  };
  const choose = async (next: ResolutionMap, save: () => Promise<unknown>) => {
    dispatch({ type: 'replace', resolutions: next });
    setPreview(undefined);
    setError(undefined);
    setSaving((count) => count + 1);
    try {
      await save();
    } catch (reason) {
      await failed(reason);
    } finally {
      setSaving((count) => count - 1);
    }
  };
  /** Does one thing at a time; false when it failed. */
  const run = async (kind: Work, action: () => Promise<unknown>): Promise<boolean> => {
    if (work) return false;
    setWork(kind);
    setError(undefined);
    try {
      await action();
      return true;
    } catch (reason) {
      await failed(reason);
      return false;
    } finally {
      setWork(undefined);
    }
  };
  const buildPreview = async () => setPreview(await previewMerge(gameId, target, planId));
  const locked = plan === undefined || !['planned', 'resolving'].includes(plan.status);
  const free = saving === 0 && codeJobId === undefined && !work;

  return {
    query,
    plan,
    sides,
    code: codeJobId === undefined ? undefined : { id: codeJobId, jobs },
    resolutions,
    preview,
    error,
    work,
    choicesLocked: locked || saving > 0 || work !== undefined,
    canPreview: free && plan !== undefined && canPreview(plan, resolutions),
    canMerge: free && plan !== undefined && (canLand(plan) || canPreview(plan, resolutions)),
    resolve: (conflictId: string, resolution: ConflictResolution) =>
      choose({ ...resolutions, [conflictId]: resolution }, () =>
        resolveMergeConflict(gameId, target, planId, conflictId, resolution),
      ),
    keepTarget: () =>
      choose(allMine(plan!.conflicts), () => resolveAllMergeConflicts(gameId, target, planId, 'theirs')),
    buildPreview: () => run('preview', buildPreview),
    /** Builds what the choices give first: only a merge that has a build can land. */
    land: () =>
      run('landing', async () => {
        if (!canLand(plan!)) await buildPreview();
        await withLease(gameId, target, (lease) => landMerge(gameId, target, planId, lease));
      }),
    /** Set once the merge can't land any more because one of its versions changed. */
    outdated,
    /** Starts the same merge from what both versions are now, with the choices that still hold; its id, or undefined. */
    restart: async (): Promise<string | undefined> => {
      let id: string | undefined;
      await run('restarting', async () => void (id = await startAgain(gameId, plan!, resolutions)));
      return id;
    },
    abandon: () => run('abandoning', () => abandonMerge(gameId, target, planId)),
  };
}

async function startAgain(gameId: string, plan: MergePlan, chosen: ResolutionMap): Promise<string> {
  const { targetBranchId: target } = plan;
  const next = await startMerge(gameId, target, plan.sourceBranchId);
  /* What can't be chosen again is asked again. The outdated merge can't do anything any more. */
  for (const [conflictId, resolution] of Object.entries(keptResolutions(plan.conflicts, chosen, next.conflicts)))
    await resolveMergeConflict(gameId, target, next.id, conflictId, resolution).catch(() => undefined);
  await abandonMerge(gameId, target, plan.id).catch(() => undefined);
  return next.id;
}

/** Somebody else is editing the version. */
export class LeaseTaken extends Error {}

/** Does what changes the version `target` with a lease on it. */
export async function withLease<Result>(
  gameId: string,
  target: string,
  change: (lease: { sessionId: string; token: number }) => Promise<Result>,
): Promise<Result> {
  const sessionId = globalThis.crypto.randomUUID();
  const lease = await acquireLease(gameId, target, sessionId);
  if (!lease.ok) {
    const text = 'Could not acquire the target version lease.';
    throw lease.kind === 'lease-lost' ? new LeaseTaken(text) : new Error(text);
  }
  try {
    return await change({ sessionId, token: lease.lease.token });
  } finally {
    await releaseLease(gameId, target, sessionId, lease.lease.token);
  }
}

const MOVED = [
  ['source_moved', 'The version changed since you started this merge.'],
  ['target_moved', 'The game changed since you started this merge.'],
] as const;
const REFUSED: Record<string, string> = {
  source_moved: 'The version changed since you started this merge. Abandon it and start again.',
  target_moved: 'The game changed since you started this merge. Abandon it and start again.',
  offer_waits_for_main: 'Another offer is still being added to the game’s files. Try again in a few minutes.',
  offer_clashes_with_main: 'An offer you merged before clashes with newer code. Settle that in Versions first.',
  merge_brought_offer: 'This merge brought an offer’s files into the game, so it can’t be undone in one step.',
};

export function mergeErrorMessage(error: unknown): string {
  const refused = offerRefusal(error, 'This game');
  if (refused) return refused;
  if (refusal(error, 'offer_saves_waiting'))
    return 'Your last changes are still being saved. Try again in a few minutes.';
  const said = Object.entries(REFUSED).find(([code]) => refusal(error, code));
  if (said) return said[1];
  if (error instanceof ApiError) {
    if (typeof error.body === 'string') return error.body;
    if (error.body !== undefined) return JSON.stringify(error.body);
  }
  return error instanceof Error ? error.message : 'Merge failed';
}
