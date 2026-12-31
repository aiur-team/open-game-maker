import { useEffect, useRef, useState } from 'react';

import type { Release } from '@ogm/contracts/browser';

import { GlassButton, GlassUserList } from '../../../components/glass';
import { usePublishChecks } from '../../../routes/game/releases/api';
import { playersProblem, playersStatus } from '../../../routes/game/releases/players';
import { ArchiveVersionDialog } from '../../../routes/game/versions/ArchiveVersionDialog';
import { NewVersionDialog } from '../../../routes/game/versions/NewVersionDialog';
import { canCreateVersion, type VersionBranch } from '../../../routes/game/versions/rules';
import { OtherVersions } from './OtherVersions';
import { PreviewRows } from './PreviewRows';
import { changelogReleases } from './release-history';
import { ReleaseChangelog } from './ReleaseChangelog';
import { versionDay } from './version-day';
import { VersionIcon } from './VersionIcon';
import { VersionRow } from './VersionRow';
import type { VersionRows, Versions } from './VersionsTool';
import type { VersionsStep } from './versions-view';
import { WhoCanPlay } from './WhoCanPlay';

/** A version that the owner let out without a passed input check says so. */
const versionDetail = ({ publishedAt, unchecked }: Release) =>
  unchecked
    ? `${versionDay(publishedAt)} · Unchecked, by ${unchecked.by}: ${unchecked.reason}`
    : versionDay(publishedAt);

/** docs/design/ux-canvas/project/Versions.dc.html: previews, Main and every release, then the other versions. */
export function VersionsList({
  gameId,
  versions,
  rows,
  onStep,
  onNavigate,
}: {
  gameId: string;
  versions: Versions;
  rows: VersionRows;
  onStep(step: VersionsStep): void;
  onNavigate?(): void;
}) {
  const { game, branches, main, builds, eligible, history, players, owner } = versions;
  const [creatingFrom, setCreatingFrom] = useState<string>();
  const [archiving, setArchiving] = useState<VersionBranch>();
  const checks = usePublishChecks(owner ? gameId : '');
  const second = useRef<HTMLDivElement>(null);
  const unfolded = useRef(rows.unfolded);
  useEffect(() => {
    /* The pressed row is gone, and what it stood for is in its place. */
    if (rows.unfolded && !unfolded.current && document.activeElement === document.body)
      second.current?.querySelector('button')?.focus({ preventScroll: true });
    unfolded.current = rows.unfolded;
  }, [rows.unfolded]);
  const gamePath = `/g/${encodeURIComponent(gameId)}`;
  const others = branches.filter(({ name }) => name !== 'main');
  const canEdit = game !== undefined && game.canEdit !== false;
  const gone = (release: Release) => builds?.find(({ id }) => id === release.buildId)?.artifact === 'gc';
  return (
    <>
      {game?.canManageRelease ? <WhoCanPlay gameId={gameId} game={game} owner={owner} /> : null}
      <GlassUserList className="mf-versions-list" material="canvas" label="Versions">
        <PreviewRows gameId={gameId} open={rows.row} onToggle={rows.toggle} onNavigate={onNavigate} />
        {main ? (
          <VersionRow
            name="Main"
            play={`${gamePath}?v=${encodeURIComponent(main.id)}&mode=play`}
            open={rows.row === 'main'}
            onToggle={() => rows.toggle('main')}
            onNavigate={onNavigate}
          >
            <div className="mf-version-acts">
              {owner ? (
                <GlassButton
                  material="canvas"
                  size="sm"
                  tone="go"
                  disabled={!eligible}
                  onClick={() => onStep({ kind: 'publish' })}
                >
                  <VersionIcon name="publish" />
                  Publish
                </GlassButton>
              ) : null}
              {canEdit ? (
                <GlassButton
                  material="canvas"
                  size="sm"
                  disabled={!canCreateVersion(branches)}
                  onClick={() => setCreatingFrom(main.id)}
                >
                  <VersionIcon name="plus" />
                  New version
                </GlassButton>
              ) : null}
            </div>
            {owner && !eligible ? <small className="mf-sub">No tested build to publish</small> : null}
          </VersionRow>
        ) : null}
        {history.map((release, index) => (
          <VersionRow
            key={release.id}
            name={`v${release.version}`}
            detail={(index === 0 && playersProblem(players)) || versionDetail(release)}
            status={playersStatus(players, release, index === 0)}
            play={gone(release) ? undefined : `${gamePath}?build=${encodeURIComponent(release.buildId)}`}
            open={rows.row === release.id}
            onToggle={() => rows.toggle(release.id)}
            onNavigate={onNavigate}
          >
            <ReleaseChangelog releases={changelogReleases(history, index)} />
            {owner && index > 0 && !gone(release) ? (
              <div className="mf-version-acts">
                <GlassButton
                  material="canvas"
                  size="sm"
                  aria-label={`Roll back to v${release.version}`}
                  onClick={() => onStep({ kind: 'rollback', release: release.id })}
                >
                  <VersionIcon name="rollback" />
                  Roll back
                </GlassButton>
              </div>
            ) : null}
          </VersionRow>
        ))}
      </GlassUserList>
      <div ref={second}>
        <OtherVersions
          gameId={gameId}
          gamePath={gamePath}
          branches={others}
          builds={builds}
          mainId={main?.id}
          checks={checks.data ?? []}
          rights={{ canPublish: owner, canEdit }}
          canCreate={canCreateVersion(branches)}
          unfolded={rows.unfolded}
          onUnfold={rows.unfold}
          open={rows.other}
          onToggle={rows.toggleOther}
          onStep={onStep}
          onCreate={setCreatingFrom}
          onArchive={setArchiving}
          onNavigate={onNavigate}
        />
      </div>
      {checks.isError ? <p role="alert">Publish checks unavailable.</p> : null}
      {creatingFrom ? (
        <NewVersionDialog
          gameId={gameId}
          fromBranchId={creatingFrom}
          suggestedNumber={branches.filter(({ status }) => status === 'active').length + 1}
          onCreated={(id) => {
            setCreatingFrom(undefined);
            rows.openVersion(id);
          }}
          onClose={() => setCreatingFrom(undefined)}
        />
      ) : null}
      {archiving ? (
        <ArchiveVersionDialog gameId={gameId} branch={archiving} onClose={() => setArchiving(undefined)} />
      ) : null}
    </>
  );
}
