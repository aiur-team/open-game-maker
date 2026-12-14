import type { Build } from '@ogm/contracts/browser';
import { useId } from 'react';

import { GlassButton, GlassPane, GlassPlayButton, GlassTag } from '../../../components/glass';
import { AGENT_EDITS_REQUIRE_MAIN } from '../../../features/build-chat/edit';
import type { VersionBranch } from './rules';

export function VersionRow({
  branch,
  build,
  current,
  mainBranchId,
  buildStatusUnavailable,
  onOpen,
  onArchive,
  onMerge,
  readOnly,
}: {
  branch: VersionBranch;
  build?: Build;
  current: boolean;
  mainBranchId?: string;
  buildStatusUnavailable?: boolean;
  readOnly?: boolean;
  onOpen(branchId: string, mode?: 'play' | 'edit'): void;
  onArchive(branch: VersionBranch): void;
  onMerge(sourceBranchId: string, targetBranchId: string): void;
}) {
  const titleId = useId();
  const active = branch.status === 'active';
  const main = branch.name === 'main';
  return (
    <GlassPane
      role="article"
      tint={current ? 'info' : undefined}
      className="version-row"
      aria-current={current ? 'true' : undefined}
      aria-label={`${branch.name} version`}
    >
      <header>
        <div>
          <h2 id={titleId}>{branch.name}</h2>
          <p className="version-number">{branch.version}</p>
        </div>
        <div className="version-row-badges">
          {current ? <GlassTag>Current</GlassTag> : null}
          <GlassTag>{branch.status}</GlassTag>
          <GlassTag>{buildStatusUnavailable ? 'Build unavailable' : (build?.status ?? 'No build')}</GlassTag>
        </div>
      </header>
      {!main && active ? <p className="version-builder-note">{AGENT_EDITS_REQUIRE_MAIN}</p> : null}
      {active ? (
        <div className="version-row-actions">
          <GlassButton size="lg" onClick={() => onOpen(branch.id)}>
            Switch to {branch.name}
          </GlassButton>
          <GlassPlayButton size="fab" aria-describedby={titleId} onClick={() => onOpen(branch.id, 'play')} />
          <GlassButton size="lg" disabled={readOnly} onClick={() => onOpen(branch.id, 'edit')}>
            Edit {branch.name}
          </GlassButton>
          {!main ? (
            <GlassButton disabled={readOnly} onClick={() => onArchive(branch)}>
              Archive {branch.name}
            </GlassButton>
          ) : null}
          {!main && mainBranchId !== undefined ? (
            <>
              <GlassButton disabled={readOnly} onClick={() => onMerge(branch.id, mainBranchId)}>
                Bring {branch.name} into main
              </GlassButton>
              <GlassButton disabled={readOnly} onClick={() => onMerge(mainBranchId, branch.id)}>
                Bring main into {branch.name}
              </GlassButton>
            </>
          ) : null}
        </div>
      ) : null}
    </GlassPane>
  );
}
