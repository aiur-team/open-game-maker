import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { ReapplyReport } from '@ogm/contracts/browser';
import type { StoreApi } from 'zustand/vanilla';
import { getDesignSnapshot, NO_BUILD_ID, type DesignSnapshot, type listJobs } from '../../features/editor/api';
import { hasChoice, inspectBuildChange, readyBuildSignal } from '../../features/editor/builds';
import { getOptionalReapply, submitReapply, type ReapplyAnswer } from '../../features/editor/reapply-api';
import type { EditorSessionState } from '../../features/editor/session';
import { ApiError } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import { isUnsaved } from './launch-snapshot';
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
  /** The session is on its way. */
  isStarting: boolean;
  setAdopted: Dispatch<SetStateAction<{ gameId: string; branch: string; snapshot: DesignSnapshot } | undefined>>;
};
type PendingBuild = { snapshot: DesignSnapshot; report: ReapplyReport };

/** Takes a finished build into the page, once its maker has said what becomes of their changes. */
export function useReadyBuild(options: Options) {
  const { gameId, branch, jobBranch, asks, activeSnapshot, jobs, setAdopted } = options;
  const [pendingBuild, setPendingBuild] = useState<PendingBuild>();
  const inspectedBuild = useRef<string | undefined>(undefined);
  const inspectedJob = useRef<string | undefined>(undefined);
  /** The builds whose questions this page has read. */
  const asked = useRef(new Set<string>());
  const now = useRef(options);
  now.current = options;
  useEffect(() => {
    inspectedBuild.current = undefined;
    inspectedJob.current = undefined;
    asked.current.clear();
    setPendingBuild(undefined);
  }, [branch, gameId]);
  /* Play opens the build without an answer. The server keeps the questions for the next time. */
  const isLeft = !asks && pendingBuild !== undefined;
  useEffect(() => {
    if (!isLeft) return;
    inspectedJob.current = inspectedBuild.current = undefined;
    asked.current.clear();
    setPendingBuild(undefined);
  }, [isLeft]);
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
        const read = () => readReport(gameId, branch, next, asks);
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
        const lease = await editorLease(now);
        const send = (held: Lease) => submitReapply(gameId, branch, buildId, held, answers);
        const sendAnew = () => withLease(gameId, branch, send);
        /* The editor's lease may have lapsed, or moved to another tab. */
        await (lease
          ? send(lease).catch((error: unknown) => {
              if (!isLeaseLost(error)) throw error;
              return sendAnew();
            })
          : sendAnew());
      }
    } catch (error) {
      if (error instanceof LeaseTaken || isLeaseLost(error))
        pushToast('Somebody else is editing. You can choose the next time you edit.');
      else if (!(error instanceof ApiError && error.status === 409)) throw error;
      else {
        /* Something else was changed meanwhile, and with it what there is to choose. */
        const left = await getOptionalReapply(gameId, branch, buildId);
        if (left.available && hasChoice(left.value)) {
          setPendingBuild({ ...pendingBuild, report: { ...left.value, dropped: pendingBuild.report.dropped } });
          throw error;
        }
      }
    }
    setAdopted({ gameId, branch, snapshot: await getDesignSnapshot(gameId, branch) });
    setPendingBuild(undefined);
  };
  return { pendingBuild, confirmBuild };
}

const isLeaseLost = (error: unknown) => error instanceof ApiError && error.status === 423;

type Lease = { sessionId: string; token: number };
const PATIENCE_MS = 15_000;

/**
 * The lease of the open editor, once its edits are saved: another one would end the session, and what it has not saved.
 * None without an editor that can save.
 */
async function editorLease(now: RefObject<Options>): Promise<Lease | undefined> {
  for (const end = Date.now() + PATIENCE_MS; ; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const { editing, isStarting } = now.current;
    const session = editing.current?.getState();
    if (session ? !isUnsaved(session) : !isStarting) return session?.readOnly ? undefined : session?.lease;
    if (Date.now() > end) throw new Error('The editor still has edits to save.');
  }
}

/** A build whose changes can't be compared opens as it is: a page that never gets there would be worse. */
async function readReport(gameId: string, branch: string, next: DesignSnapshot, asks: boolean) {
  if (!asks) return { available: false as const };
  try {
    return await getOptionalReapply(gameId, branch, next.buildId);
  } catch (error) {
    if (error instanceof ApiError && error.status < 500 && error.status !== 409) return { available: false as const };
    throw error;
  }
}
