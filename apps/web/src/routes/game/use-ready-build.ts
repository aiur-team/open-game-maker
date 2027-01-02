import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { ReapplyReport } from '@ogm/contracts/browser';
import {
  getDesignSnapshot,
  getOptionalReapply,
  submitReapply,
  type DesignSnapshot,
  type ReapplyAnswer,
  type listJobs,
} from '../../features/editor/api';
import { inspectBuildChange, needsReview, readyBuildSignal } from '../../features/editor/builds';
import { ApiError } from '../../lib/api/client';
import { withLease } from './merge/use-merge';

type Options = {
  gameId: string;
  branch: string;
  jobBranch: string;
  /** Only who may change the game is asked what to do with the changes. */
  canEdit: boolean;
  activeSnapshot: DesignSnapshot | undefined;
  jobs: Awaited<ReturnType<typeof listJobs>>['jobs'] | undefined;
  setAdopted: Dispatch<SetStateAction<{ gameId: string; branch: string; snapshot: DesignSnapshot } | undefined>>;
};
type PendingBuild = { snapshot: DesignSnapshot; report: ReapplyReport };

/** Takes a finished build into the page, once its maker has said what becomes of their changes. */
export function useReadyBuild({ gameId, branch, jobBranch, canEdit, activeSnapshot, jobs, setAdopted }: Options) {
  const [pendingBuild, setPendingBuild] = useState<PendingBuild>();
  const inspectedBuild = useRef<string | undefined>(undefined);
  const inspectedJob = useRef<string | undefined>(undefined);
  useEffect(() => {
    inspectedBuild.current = undefined;
    inspectedJob.current = undefined;
    setPendingBuild(undefined);
  }, [branch, gameId]);
  useEffect(() => {
    const signal = readyBuildSignal(jobs ?? [], jobBranch);
    if (signal === undefined || signal === inspectedJob.current || activeSnapshot === undefined || gameId === '')
      return;
    inspectedJob.current = signal;
    let [active, settled] = [true, false];
    void getDesignSnapshot(gameId, branch)
      .then(async (next) => {
        if (!active || next.buildId === activeSnapshot.buildId || inspectedBuild.current === next.buildId) return;
        inspectedBuild.current = next.buildId;
        const change = await inspectBuildChange(activeSnapshot, next, () => readReport(gameId, branch, next, canEdit));
        if (!active) return;
        if (change.kind === 'switch') setAdopted({ gameId, branch, snapshot: change.snapshot });
        else if (change.kind === 'review') setPendingBuild({ snapshot: change.snapshot, report: change.report });
      })
      .catch(() => {
        inspectedJob.current = undefined;
        inspectedBuild.current = undefined;
      })
      .finally(() => (settled = true));
    return () => {
      active = false;
      /* The page moved on before the answer came, so the next look has to ask again. */
      if (!settled) inspectedJob.current = inspectedBuild.current = undefined;
    };
  }, [activeSnapshot, branch, canEdit, gameId, jobBranch, jobs, setAdopted]);

  const confirmBuild = async (answers: ReapplyAnswer[]) => {
    if (!pendingBuild) return;
    const { buildId } = pendingBuild.snapshot;
    try {
      if (answers.length)
        await withLease(gameId, branch, (lease) => submitReapply(gameId, branch, buildId, lease, answers));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error;
      /* Something else was changed meanwhile, and with it what there is to choose. */
      const again = await getOptionalReapply(gameId, branch, buildId);
      if (again.available && needsReview(again.value)) {
        setPendingBuild({ ...pendingBuild, report: again.value });
        throw error;
      }
    }
    setAdopted({ gameId, branch, snapshot: await getDesignSnapshot(gameId, branch) });
    setPendingBuild(undefined);
  };
  return { pendingBuild, confirmBuild };
}

/** A build whose changes can't be compared opens as it is: a page that never gets there would be worse. */
async function readReport(gameId: string, branch: string, next: DesignSnapshot, canEdit: boolean) {
  if (!canEdit) return { available: false as const };
  return getOptionalReapply(gameId, branch, next.buildId).catch((error: unknown) => {
    if (error instanceof ApiError && error.status < 500 && error.status !== 409) return { available: false as const };
    throw error;
  });
}
