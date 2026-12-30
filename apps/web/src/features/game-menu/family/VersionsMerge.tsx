import { useEffect, useState } from 'react';

import type { MergeConflict, MergePlan } from '@ogm/contracts/browser';

import { GlassButton, GlassOption, GlassOrb } from '../../../components/glass';
import { FramePreview } from '../../../routes/game/merge/FramePreview';
import {
  conflictName,
  displayValue,
  isOffer,
  sideValue,
  type ConflictResolution,
} from '../../../routes/game/merge/resolution';
import { mergeErrorMessage, useMerge, useStartedMerge } from '../../../routes/game/merge/use-merge';
import '../../../routes/game/merge/merge.css';
import type { VersionBranch } from '../../../routes/game/versions/rules';
import { VersionIcon } from './VersionIcon';
import { useStepHead, type StepProps } from './versions-step';
import type { VersionsStep } from './versions-view';
import { VersionsMergeMore } from './VersionsMergeMore';

type MergeStep = Extract<VersionsStep, { kind: 'merge' }>;
type Merge = ReturnType<typeof useMerge>;

const capital = (name: string) => name.slice(0, 1).toUpperCase() + name.slice(1);
const mergeTitle = (source: string | undefined, target: string | undefined) =>
  !source ? 'Merge' : source === 'main' && target ? `Merge main into ${target}` : `Merge ${source}`;

/** docs/design/ux-canvas/project/VersionsMerge.dc.html */
export function VersionsMerge({
  merge,
  branches,
  onStep,
  onLeave,
  ...step
}: StepProps & {
  merge: MergeStep;
  branches: readonly VersionBranch[];
  onStep(step: VersionsStep): void;
  /** Closes the window, for the build that opens behind it. */
  onLeave(): void;
}) {
  const name = (id: string | undefined) => branches.find((branch) => branch.id === id)?.name;
  const { target, source, plan } = merge;
  const onRestarted = (id: string) => onStep({ kind: 'merge', target, source, plan: id });
  const started = useStartedMerge(step.gameId, { target, source, plan }, onRestarted);
  if (plan !== undefined)
    return (
      <PlannedMerge key={plan} {...{ ...step, target, name, onLeave, onRestarted }} planId={plan} source={source} />
    );
  return (
    <MergeWait
      {...step}
      title={mergeTitle(name(source), name(target))}
      label="Starting merge…"
      error={started.error}
      onRetry={started.retry}
    />
  );
}

function MergeWait({
  title,
  label,
  error,
  onRetry,
  ...step
}: Pick<StepProps, 'onTitle' | 'onBusy'> & { title: string; label: string; error?: string; onRetry(): void }) {
  useStepHead(step, title, false);
  return (
    <div className="mf-versions-step">
      {error === undefined ? (
        <p className="mf-versions-lead">{label}</p>
      ) : (
        <p className="mf-versions-lead" role="alert">
          {error}{' '}
          <GlassButton size="sm" onClick={onRetry}>
            Try again
          </GlassButton>
        </p>
      )}
    </div>
  );
}

function PlannedMerge({
  planId,
  target,
  source,
  name,
  onLeave,
  onRestarted,
  ...step
}: StepProps & {
  planId: string;
  target: string;
  source?: string;
  name(id: string | undefined): string | undefined;
  onLeave(): void;
  onRestarted(id: string): void;
}) {
  const merge = useMerge(step.gameId, target, planId);
  const [at, setAt] = useState(0);
  const { plan } = merge;
  const count = plan?.conflicts.length ?? 0;
  useEffect(() => setAt((index) => Math.min(index, Math.max(0, count - 1))), [count]);
  const title = mergeTitle(name(plan?.sourceBranchId ?? source), name(target));
  useStepHead(step, title, merge.work !== undefined);

  if (plan === undefined)
    return (
      <MergeWait
        {...step}
        title={title}
        label="Loading merge…"
        error={merge.query.isError ? mergeErrorMessage(merge.query.error) : undefined}
        onRetry={() => void merge.query.refetch()}
      />
    );
  const conflict = plan.conflicts[at];
  const names = {
    /* A fork's version has no name here. */
    source: capital(isOffer(plan, step.gameId) ? 'Theirs' : (name(plan.sourceBranchId) ?? 'Theirs')),
    target: capital(name(target) ?? 'Mine'),
  };
  const land = async () => {
    if (await merge.land()) step.onDone(target);
  };
  const restart = async () => {
    const id = await merge.restart();
    if (id !== undefined) onRestarted(id);
  };
  return (
    <>
      <div className="mf-versions-step">
        {conflict ? (
          <>
            <ConflictSteps plan={plan} at={at} onGo={setAt} />
            <ConflictSides gameId={step.gameId} conflict={conflict} merge={merge} names={names} />
          </>
        ) : (
          <p className="mf-versions-lead">No design conflicts.</p>
        )}
        {merge.error ? (
          <p className="versioning-dialog-error" role="alert">
            {merge.error}{' '}
            {merge.outdated ? (
              <GlassButton size="sm" disabled={merge.work !== undefined} onClick={() => void restart()}>
                Start again
              </GlassButton>
            ) : null}
          </p>
        ) : null}
        <div className="mf-version-acts">
          <GlassButton
            material="canvas"
            tone="go"
            block
            aria-disabled={merge.canMerge ? undefined : true}
            onClick={() => void land()}
          >
            <VersionIcon name="merge" />
            {merge.work === 'landing' ? 'Merging…' : 'Merge'}
          </GlassButton>
        </div>
      </div>
      <VersionsMergeMore
        gameId={step.gameId}
        merge={merge}
        plan={plan}
        conflict={conflict}
        target={names.target}
        onAbandoned={() => step.onDone()}
        onLeave={onLeave}
      />
    </>
  );
}

function ConflictSteps({ plan, at, onGo }: { plan: MergePlan; at: number; onGo(index: number): void }) {
  const last = plan.conflicts.length - 1;
  return (
    <div className="mf-versions-count">
      <GlassOrb tone="quiet" aria-label="Previous" disabled={at === 0} onClick={() => onGo(at - 1)}>
        <VersionIcon name="previous" />
      </GlassOrb>
      <div aria-live="polite">
        <div className="mf-versions-count-name">{conflictName(plan.conflicts[at]!)}</div>
        <div className="mf-versions-count-at">
          {at + 1} of {last + 1}
        </div>
      </div>
      <GlassOrb tone="quiet" aria-label="Next" disabled={at >= last} onClick={() => onGo(at + 1)}>
        <VersionIcon name="next" />
      </GlassOrb>
    </div>
  );
}

/** What comes in on the left, what is there on the right. The plan calls them `ours` and `theirs`. */
function ConflictSides({
  gameId,
  conflict,
  merge,
  names,
}: {
  gameId: string;
  conflict: MergeConflict;
  merge: Merge;
  names: { source: string; target: string };
}) {
  const chosen = merge.resolutions[conflict.id];
  if (merge.sides.failed)
    return (
      <p className="mf-versions-lead" role="alert">
        Comparison unavailable.{' '}
        <GlassButton size="sm" onClick={merge.sides.retry}>
          Try again
        </GlassButton>
      </p>
    );
  const side = (resolution: Extract<ConflictResolution, string>, value: unknown, name: string) => {
    const snapshot = resolution === 'ours' ? merge.sides.source : merge.sides.target;
    return (
      <GlassOption
        material="picture"
        accent="info"
        label={displayValue(value)}
        detail={name}
        selected={chosen === resolution}
        aria-disabled={merge.choicesLocked || undefined}
        icon={
          /* The design's picture says nothing of a scene, preset or fight. */
          snapshot && !conflict.saved ? (
            <FramePreview gameId={gameId} entityId={conflict.entityId} snapshot={snapshot} />
          ) : (
            <span className="merge-frame" />
          )
        }
        onClick={() => void merge.resolve(conflict.id, resolution)}
      />
    );
  };
  return (
    <div className="mf-versions-sides" role="group" aria-label={conflictName(conflict)}>
      {side('ours', sideValue(conflict.ours), names.source)}
      {side('theirs', sideValue(conflict.theirs), names.target)}
    </div>
  );
}
