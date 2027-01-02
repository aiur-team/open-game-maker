import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { ReapplyReport } from '@ogm/contracts/browser';
import type { StoreApi } from 'zustand/vanilla';
import {
  getDesignSnapshot,
  getOptionalReapply,
  NO_BUILD_ID,
  submitReapply,
  type DesignSnapshot,
  type ReapplyAnswer,
  type listJobs,
} from '../../features/editor/api';
import { hasChoice, inspectBuildChange, readyBuildSignal } from '../../features/editor/builds';
import type { EditorSessionState } from '../../features/editor/session';
import { ApiError } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import { LeaseTaken, withLease } from './merge/use-merge';

type Options = {
  gameId: string;
  branch: string;
  jobBranch: string;
  /** Only the editor asks what becomes of the changes. In Play a build opens at once, and its questions wait. */
  asks: boolean;
  activeSnapshot: DesignSnapshot | undefined;
  jobs: Awaited<ReturnType<typeof listJobs>>['jobs'] | undefined;
  /** Holds the editor's session while it runs. */
  editing: RefObject<StoreApi<EditorSessionState> | undefined>;
  setAdopted: Dispatch<SetStateAction<{ gameId: string; branch: string; snapshot: DesignSnapshot } | undefined>>;
};
type PendingBuild = { snapshot: DesignSnapshot; report: ReapplyReport };

/** Takes a finished build into the page, once its maker has said what becomes of their changes. */
export function useReadyBuild(options: Options) {
  const { gameId, branch, jobBranch, asks, activeSnapshot, jobs, editing, setAdopted } = options;
  const [pendingBuild, setPendingBuild] = useState<PendingBuild>();
  const inspectedBuild = useRef<string | undefined>(undefined);
  const inspectedJob = useRef<string | undefined>(undefined);
  /** The builds whose questions this page has read. */
  const asked = useRef(new Set<string>());
  useEffect(() => {
    inspectedBuild.current = undefined;
    inspectedJob.current = undefined;
    asked.current.clear();
    setPendingBuild(undefined);
  }, [branch, gameId]);
  useEffect(() => {
    if (activeSnapshot === undefined || gameId === '') return;
    const signal = readyBuildSignal(jobs ?? [], jobBranch);
    const isNews = signal !== undefined && signal !== inspectedJob.current;
    /* The build may have landed while the maker was away. */
    const isUnasked = asks && activeSnapshot.buildId !== NO_BUILD_ID && !asked.current.has(activeSnapshot.buildId);
    if (!isNews && !isUnasked) return;
    if (isNews) inspectedJob.current = signal;
    if (isUnasked) asked.current.add(activeSnapshot.buildId);
    let [active, settled] = [true, false];
    const again = () => {
      inspectedJob.current = inspectedBuild.current = undefined;
      if (isUnasked) asked.current.delete(activeSnapshot.buildId);
    };
    void getDesignSnapshot(gameId, branch)
      .then(async (next) => {
        if (!active) return;
        const read = () => readReport(gameId, branch, next, asks, activeSnapshot);
        if (next.buildId === activeSnapshot.buildId) {
          const waiting = isUnasked ? await read() : undefined;
          if (active && waiting?.available && hasChoice(waiting.value))
            setPendingBuild({ snapshot: next, report: waiting.value });
          return;
        }
        if (!isNews || inspectedBuild.current === next.buildId) return;
        inspectedBuild.current = next.buildId;
        const change = await inspectBuildChange(activeSnapshot, next, read);
        if (!active) return;
        if (asks) asked.current.add(next.buildId);
        setPendingBuild(change.kind === 'review' ? { snapshot: next, report: change.report } : undefined);
        if (change.kind === 'switch') setAdopted({ gameId, branch, snapshot: next });
      })
      .catch(again)
      .finally(() => (settled = true));
    return () => {
      active = false;
      /* The page moved on before the answer came, so the next look has to ask again. */
      if (!settled) again();
    };
  }, [activeSnapshot, asks, branch, gameId, jobBranch, jobs, setAdopted]);

  const confirmBuild = async (answers: ReapplyAnswer[]) => {
    if (!pendingBuild) return;
    const { buildId } = pendingBuild.snapshot;
    try {
      if (answers.length) {
        await withLease(gameId, branch, (lease) => submitReapply(gameId, branch, buildId, lease, answers));
        endSession(editing);
      }
    } catch (error) {
      const isTaken = error instanceof LeaseTaken || (error instanceof ApiError && error.status === 423);
      if (isTaken) pushToast('Somebody else is editing. You can choose the next time you edit.');
      else if (!(error instanceof ApiError && error.status === 409)) throw error;
      else {
        /* Something else was changed meanwhile, and with it what there is to choose. */
        const now = await getOptionalReapply(gameId, branch, buildId);
        if (now.available && hasChoice(now.value)) {
          setPendingBuild({ ...pendingBuild, report: { ...now.value, dropped: pendingBuild.report.dropped } });
          throw error;
        }
        endSession(editing);
      }
    }
    setAdopted({ gameId, branch, snapshot: await getDesignSnapshot(gameId, branch) });
    setPendingBuild(undefined);
  };
  return { pendingBuild, confirmBuild };
}

/** The answers took the lease of the editor behind the card. It starts again with the answered design. */
function endSession(editing: Options['editing']): void {
  void editing.current?.getState().loseLease();
}

/** A build whose changes can't be compared opens as it is: a page that never gets there would be worse. */
async function readReport(
  gameId: string,
  branch: string,
  next: DesignSnapshot,
  asks: boolean,
  { doc: before }: DesignSnapshot,
) {
  if (!asks) return { available: false as const };
  try {
    const report = await getOptionalReapply(gameId, branch, next.buildId);
    if (!report.available) return report;
    /* A thing that its maker had taken away was not lost with the build. */
    const dropped = report.value.dropped.filter(({ key, reason }) => {
      const target = key.slice(key.lastIndexOf('@') + 1);
      return reason !== 'target_removed' || before.entities[target] !== undefined;
    });
    return { ...report, value: { ...report.value, dropped } };
  } catch (error) {
    if (error instanceof ApiError && error.status < 500 && error.status !== 409) return { available: false as const };
    throw error;
  }
}
