import { useEffect, useId, useState } from 'react';

import type { MergeConflict, MergePlan } from '@ogm/contracts/browser';

import { GlassButton, GlassField, GlassInput, GlassTag } from '../../../components/glass';
import { FramePreview } from '../../../routes/game/merge/FramePreview';
import {
  allowsBoth,
  displayValue,
  parseScalar,
  scalarValue,
  sideValue,
  type ConflictResolution,
} from '../../../routes/game/merge/resolution';
import type { useMerge } from '../../../routes/game/merge/use-merge';
import { VersioningDialog } from '../../../routes/game/versions/VersioningDialog';
import { useDock } from '../../build-chat/dock';

const KINDS: Record<MergeConflict['kind'], string> = {
  both_changed: 'Both of you changed this',
  delete_vs_edit: 'One side removed it',
  control_removed: 'A newer build removed this control',
};

/** What a merge can do besides the board's two sides, below them where the window scrolls to it. */
export function VersionsMergeMore({
  gameId,
  merge,
  plan,
  conflict,
  target,
  onAbandoned,
  onLeave,
}: {
  gameId: string;
  merge: ReturnType<typeof useMerge>;
  plan: MergePlan;
  conflict?: MergeConflict;
  /** The name of the version that the merge goes into. */
  target: string;
  onAbandoned(): void;
  onLeave(): void;
}) {
  const [abandoning, setAbandoning] = useState(false);
  const { code, preview } = merge;
  const codeJob = code?.jobs.data?.jobs.find(({ id }) => id === code.id);
  const abandon = async () => {
    if (await merge.abandon()) onAbandoned();
    else setAbandoning(false);
  };
  return (
    <div className="mf-versions-more">
      {code ? (
        <div role="alert">
          <p>The code build needs attention before this merge can land.</p>
          {code.jobs.isError ? (
            <p>
              Conflict build unavailable.{' '}
              <GlassButton size="sm" onClick={() => void code.jobs.refetch()}>
                Try again
              </GlassButton>
            </p>
          ) : null}
          <GlassButton
            size="sm"
            disabled={codeJob === undefined}
            onClick={() => {
              onLeave();
              useDock.getState().openChat(code.id, code.jobs.data?.jobs ?? []);
            }}
          >
            Open conflict build
          </GlassButton>
        </div>
      ) : null}
      {conflict ? (
        <OtherChoices
          key={conflict.id}
          conflict={conflict}
          resolution={merge.resolutions[conflict.id]}
          disabled={merge.choicesLocked}
          onResolve={(resolution) => void merge.resolve(conflict.id, resolution)}
        />
      ) : null}
      <div className="mf-version-acts">
        {plan.conflicts.length > 0 ? (
          <GlassButton
            material="canvas"
            size="sm"
            disabled={merge.choicesLocked}
            onClick={() => void merge.keepTarget()}
          >
            Keep all of {target}
          </GlassButton>
        ) : null}
        <GlassButton material="canvas" size="sm" disabled={!merge.canPreview} onClick={() => void merge.buildPreview()}>
          {merge.work === 'preview' ? 'Building preview…' : 'Preview'}
        </GlassButton>
        <GlassButton
          material="canvas"
          size="sm"
          disabled={merge.work !== undefined}
          onClick={() => setAbandoning(true)}
        >
          Abandon
        </GlassButton>
      </div>
      {preview ? (
        <section aria-label="Merge preview">
          <FramePreview
            gameId={gameId}
            snapshot={{ buildId: preview.previewBuildId, rev: preview.rev, doc: preview.doc }}
          />
        </section>
      ) : null}
      <div className="mf-versions-tags">
        <GlassTag>{plan.status}</GlassTag>
        <GlassTag>{plan.auto.length} automatic changes</GlassTag>
        <GlassTag>{code ? 'Code needs work' : `Code ${String(plan.code)}`}</GlassTag>
      </div>
      {abandoning ? (
        <VersioningDialog
          title="Abandon merge?"
          busy={merge.work === 'abandoning'}
          onClose={() => setAbandoning(false)}
        >
          <p>Your versions stay unchanged.</p>
          <div className="versioning-dialog-actions">
            <GlassButton disabled={merge.work === 'abandoning'} onClick={() => setAbandoning(false)}>
              Cancel
            </GlassButton>
            <GlassButton tone="go" size="lg" disabled={merge.work === 'abandoning'} onClick={() => void abandon()}>
              {merge.work === 'abandoning' ? 'Abandoning…' : 'Abandon merge'}
            </GlassButton>
          </div>
        </VersioningDialog>
      ) : null}
    </div>
  );
}

/** A difference's kind and place, both sides at once where that is possible, or a value of one's own. */
function OtherChoices({
  conflict,
  resolution,
  disabled,
  onResolve,
}: {
  conflict: MergeConflict;
  resolution?: ConflictResolution;
  disabled: boolean;
  onResolve(resolution: ConflictResolution): void;
}) {
  const customId = useId();
  const scalar = scalarValue(sideValue(conflict.theirs)) ?? scalarValue(sideValue(conflict.ours));
  const own = typeof resolution === 'object' ? displayValue(resolution.value) : undefined;
  const [custom, setCustom] = useState(own ?? '');
  useEffect(() => setCustom(own ?? ''), [own]);
  const save = () => {
    if (custom.trim() !== '' && custom !== own) onResolve({ value: parseScalar(custom, scalar) });
  };
  return (
    <>
      <p>
        {KINDS[conflict.kind]} <code>{conflict.path}</code>
      </p>
      {allowsBoth(conflict) ? (
        <GlassButton
          material="canvas"
          size="sm"
          pressed={resolution === 'both'}
          disabled={disabled}
          onClick={() => onResolve('both')}
        >
          Both
        </GlassButton>
      ) : null}
      {scalar === undefined ? null : (
        <GlassField id={customId} label="Value">
          <GlassInput
            id={customId}
            aria-label="Custom value"
            disabled={disabled}
            value={custom}
            onBlur={(event) => {
              if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-controller-keyboard]'))
                return;
              save();
            }}
            onChange={(event) => setCustom(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              save();
            }}
          />
        </GlassField>
      )}
    </>
  );
}
