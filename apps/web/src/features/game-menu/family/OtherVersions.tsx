import { useEffect } from 'react';
import { Link } from 'react-router';

import type { Build } from '@ogm/contracts/browser';

import { GlassButton, GlassMenuItem, GlassUserList } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { useLookedAt } from '../../../lib/looked-at';
import type { PublishCheckRecord } from '../../../routes/game/releases/api';
import type { VersionBranch } from '../../../routes/game/versions/rules';
import { AGENT_EDITS_REQUIRE_MAIN } from '../../build-chat/edit';
import { versionDay } from './version-day';
import { VersionIcon } from './VersionIcon';
import { VersionRow } from './VersionRow';
import type { VersionsStep } from './versions-view';

export type OtherVersionsProps = {
  gameId: string;
  gamePath: string;
  /** Every version but main, archived and merged ones too. */
  branches: readonly VersionBranch[];
  builds?: readonly Build[];
  mainId?: string;
  checks: readonly PublishCheckRecord[];
  rights: { canPublish: boolean; canEdit: boolean };
  /** Whether one more version fits. */
  canCreate: boolean;
  /** Pressed "Other versions": its rows stand in its place. */
  unfolded: boolean;
  onUnfold(): void;
  open: string | undefined;
  onToggle(id: string): void;
  onStep(step: VersionsStep): void;
  onCreate(from: string): void;
  onArchive(branch: VersionBranch): void;
  onNavigate?(): void;
};

/** The second list: "Other versions", then one row for each. */
export function OtherVersions(props: OtherVersionsProps) {
  const { gameId, branches, checks, rights, unfolded, open, onToggle, onUnfold } = props;
  const { isNew, look } = useLookedAt(gameId);
  const outside = ({ id, status, changedOutside }: VersionBranch) =>
    rights.canEdit && status === 'active' && changedOutside !== undefined && isNew(`version:${id}`, changedOutside);
  const looked = unfolded ? branches.find((branch) => branch.id === open && outside(branch)) : undefined;
  useEffect(() => {
    if (looked?.changedOutside) look(`version:${looked.id}`, looked.changedOutside);
  }, [looked, look]);
  if (branches.length === 0 && checks.length === 0) return null;
  const active = branches.filter(({ status }) => status === 'active');
  const waiting = active.some(outside);
  return (
    <GlassUserList className="mf-versions-list mf-versions-other" material="canvas" label="Other versions">
      {branches.length > 0 && !unfolded ? (
        <VersionRow
          name="Other versions"
          detail={[...active.map(({ name }) => name), ...(waiting ? [CHANGED_OUTSIDE.label] : [])].join(' · ')}
          waiting={waiting ? 'Not looked at yet' : undefined}
          open={false}
          onToggle={onUnfold}
        />
      ) : (
        <>
          {branches.map((branch) => (
            <BranchRow key={branch.id} branch={branch} waiting={outside(branch) && branch !== looked} {...props} />
          ))}
          {checks.length > 0 ? (
            <VersionRow name="Publish checks" open={open === 'checks'} onToggle={() => onToggle('checks')}>
              <PublishChecks records={checks} />
            </VersionRow>
          ) : null}
        </>
      )}
    </GlassUserList>
  );
}

const CHANGED_OUTSIDE = { tone: 'wait', label: 'Changed on GitHub' } as const;

function BranchRow({
  branch,
  waiting,
  gamePath,
  builds,
  mainId,
  rights,
  canCreate,
  open,
  onToggle,
  onStep,
  onCreate,
  onArchive,
  onNavigate,
}: OtherVersionsProps & { branch: VersionBranch; waiting: boolean }) {
  const { id, name, status, version, createdAt, latestBuildId, changedOutside } = branch;
  const active = status === 'active';
  const outside = active && changedOutside;
  const build = builds?.find((candidate) => candidate.id === latestBuildId);
  const at = `${gamePath}?v=${encodeURIComponent(id)}`;
  const action = (icon: string, label: string, onClick: () => void, disabled = false) => (
    <GlassMenuItem className="mf-act" disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
      <span className="mf-grow">{label}</span>
    </GlassMenuItem>
  );
  return (
    <VersionRow
      name={name}
      detail={createdAt ? versionDay(createdAt) : undefined}
      status={outside ? CHANGED_OUTSIDE : active ? undefined : { tone: 'wait', label: status }}
      waiting={waiting ? 'Not looked at yet' : undefined}
      play={active && latestBuildId ? `${at}&mode=play` : undefined}
      open={open === id}
      onToggle={() => onToggle(id)}
      onNavigate={onNavigate}
    >
      {outside && rights.canEdit ? (
        <p className="mf-note">
          Someone changed this version on GitHub: your changes stay safe here, and a new version from here takes them
          there again.
        </p>
      ) : null}
      {active && rights.canPublish && mainId ? (
        <div className="mf-version-acts">
          <GlassButton
            material="canvas"
            size="sm"
            tone="go"
            aria-label={`Merge ${name}`}
            onClick={() => onStep({ kind: 'merge', target: mainId, source: id })}
          >
            <VersionIcon name="merge" />
            Merge
          </GlassButton>
        </div>
      ) : null}
      {active && rights.canEdit ? (
        <Link className="ogm-glass-row ogm-glass-menu-item mf-act" to={`${at}&mode=edit`} onClick={onNavigate}>
          <Icon name="edit" />
          <span className="mf-grow">
            Edit {name}
            <small className="mf-sub">{AGENT_EDITS_REQUIRE_MAIN}</small>
          </span>
        </Link>
      ) : null}
      {active && rights.canPublish && mainId
        ? action('fork', `Bring main into ${name}`, () => onStep({ kind: 'merge', target: id, source: mainId }))
        : null}
      {active && rights.canEdit ? action('plus', 'New version from here', () => onCreate(id), !canCreate) : null}
      {active && rights.canEdit ? action('canvasArchive', `Archive ${name}`, () => onArchive(branch)) : null}
      <small className="mf-sub">
        {version} · {builds ? (build?.status ?? 'No build') : 'Build unavailable'}
      </small>
    </VersionRow>
  );
}

function PublishChecks({ records }: { records: readonly PublishCheckRecord[] }) {
  return (
    <div className="mf-changelog">
      {records.map((record) => (
        <section key={record.id} aria-label={`Publish check ${new Date(record.createdAt).toLocaleString()}`}>
          <h3>
            {record.result} · {record.surface} · {new Date(record.createdAt).toLocaleString()}
          </h3>
          <ul>
            <li>Publish: {record.publishResult}</li>
            <li>Commit {record.gitSha}</li>
            {record.buildId ? <li>Build {record.buildId}</li> : null}
            {record.artifactSha256 ? <li>Artifact SHA-256: {record.artifactSha256}</li> : null}
            {record.testArtifactSha256 ? <li>Test build SHA-256: {record.testArtifactSha256}</li> : null}
            {record.sizes.length > 0 ? <li>Sizes: {record.sizes.join(', ')}</li> : null}
            {record.checks.map((check) => (
              <li key={check.name}>
                {check.name}: {check.result}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
