import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import type { Release } from '@ogm/contracts/browser';

import {
  GlassButton,
  GlassMenuItem,
  GlassPlayButton,
  GlassRow,
  GlassSegmented,
  GlassUserList,
} from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import { hasOwnerRights } from '../../../routes/admin/guard';
import { PublishDialog } from '../../../routes/game/releases/PublishDialog';
import { useReleases } from '../../../routes/game/releases/api';
import { playersProblem, playersStatus } from '../../../routes/game/releases/players';
import { RollbackDialog } from '../../../routes/game/releases/RollbackDialog';
import { useBuilds, useVersionBranches } from '../../../routes/game/versions/api';
import { NewVersionDialog } from '../../../routes/game/versions/NewVersionDialog';
import { canCreateVersion, publishableBuild } from '../../../routes/game/versions/rules';
import '../../../routes/game/versions/versioning.css';
import { AGENT_EDITS_REQUIRE_MAIN } from '../../build-chat/edit';
import { getGame } from '../../editor/api';
import { PreviewsFold } from './PreviewsFold';
import { changelogReleases } from './release-history';
import { ReleaseChangelog } from './ReleaseChangelog';
import { VersionRow } from './VersionRow';
import './versions-tool.css';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** A version that the owner let out without a passed input check says so. */
const versionDetail = ({ publishedAt, unchecked }: Release) =>
  unchecked ? `${day(publishedAt)} · Unchecked, by ${unchecked.by}: ${unchecked.reason}` : day(publishedAt);

type Visibility = 'private' | 'soon' | 'live';
const VISIBILITY: { value: Visibility; icon: string; label: string; change: object }[] = [
  {
    value: 'private',
    icon: 'eyeOff',
    label: 'Private',
    /* Without preserveVisibility the server lists a coming-soon game as it releases it. */
    change: { visibility: 'private', releaseState: 'released', preserveVisibility: true },
  },
  { value: 'soon', icon: 'eye', label: 'Soon', change: { releaseState: 'coming_soon', preserveVisibility: true } },
  { value: 'live', icon: 'play', label: 'Playable', change: { visibility: 'listed', releaseState: 'released' } },
];

/** Main, then every release newest first, each opening what can be done with it. */
export function VersionsTool({ gameId, onNavigate }: { gameId: string; onNavigate?(): void }) {
  const buildTitleId = useId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const game = useQuery({ queryKey: ['game', gameId], queryFn: () => getGame(gameId) });
  const releases = useReleases(gameId);
  const userId = useSession().data?.user.id;
  const branches = useVersionBranches(gameId);
  const builds = useBuilds(gameId);
  const [open, setOpen] = useState<string>();
  const [rollback, setRollback] = useState<Release>();
  const [publishing, setPublishing] = useState<string>();
  const [creating, setCreating] = useState(false);
  const setVisibility = useMutation({
    mutationFn: (change: object) => api(`/games/${encodeURIComponent(gameId)}`, { method: 'PATCH', json: change }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['games'] }),
      ]),
  });
  const history = [...(releases.data?.releases ?? [])].reverse();
  const players = releases.data?.players;
  const rows = branches.data ?? [];
  const main = rows.find(({ name }) => name === 'main');
  const others = rows.filter(({ name, status }) => name !== 'main' && status === 'active');
  const eligible = main ? publishableBuild(main, builds.data ?? []) : undefined;
  const gamePath = `/g/${encodeURIComponent(gameId)}`;
  const visibility: Visibility =
    game.data?.releaseState === 'coming_soon' ? 'soon' : game.data?.visibility === 'listed' ? 'live' : 'private';
  const toggle = (id: string) => () => setOpen((current) => (current === id ? undefined : id));
  const link = (to: string, icon: string, title: string, sub?: string) => (
    <Link className="ogm-glass-row ogm-glass-menu-item mf-act" to={to} onClick={onNavigate}>
      <Icon name={icon} />
      <span className="mf-grow">
        {title}
        {sub ? <small className="mf-sub">{sub}</small> : null}
      </span>
    </Link>
  );
  const playLink = (to: string, id: string, title: string, sub: string) => (
    <GlassRow className="mf-act">
      <GlassPlayButton to={to} aria-describedby={`${buildTitleId}-${id}`} onClick={onNavigate} />
      <span className="mf-grow" id={`${buildTitleId}-${id}`}>
        {title}
        <small className="mf-sub">{sub}</small>
      </span>
    </GlassRow>
  );
  const button = (onClick: () => void, icon: string, title: string, sub: string, disabled = false) => (
    <GlassMenuItem className="mf-act" disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
      <span className="mf-grow">
        {title}
        <small className="mf-sub">{sub}</small>
      </span>
    </GlassMenuItem>
  );

  return (
    <>
      {releases.isPending || branches.isPending ? <p className="mf-note">Loading…</p> : null}
      {releases.isError || branches.isError ? <p role="alert">Versions unavailable</p> : null}
      {game.data?.canManageRelease ? (
        <div className="mf-vis">
          <GlassSegmented
            label="Who can play"
            value={visibility}
            disabled={setVisibility.isPending}
            options={VISIBILITY.map((option) => ({
              value: option.value,
              label: (
                <>
                  <Icon name={option.icon} />
                  {option.label}
                </>
              ),
              /* Whoever lacks the owner's rights may still show or hide the Soon card. */
              disabled: option.value !== 'soon' && !hasOwnerRights(game.data!, userId),
            }))}
            onValueChange={(value) => {
              const option = VISIBILITY.find((item) => item.value === value)!;
              if (visibility !== option.value) setVisibility.mutate(option.change);
              /* Their only way back out of Soon is pressing it again. */
              else if (option.value === 'soon' && !hasOwnerRights(game.data!, userId))
                setVisibility.mutate({ releaseState: 'released', preserveVisibility: true });
            }}
          />
        </div>
      ) : null}
      {setVisibility.isError ? <p role="alert">Couldn’t change who can play.</p> : null}
      <GlassUserList className="mf-versions-list" label="Versions">
        {main ? (
          <VersionRow
            name="Main"
            play={`${gamePath}?v=${encodeURIComponent(main.id)}&mode=play`}
            open={open === 'main'}
            onToggle={toggle('main')}
            onNavigate={onNavigate}
          >
            {button(
              () => setPublishing(eligible?.id),
              'publish',
              'Publish',
              eligible ? 'Players get this build' : 'No tested build to publish',
              !eligible || !game.data,
            )}
            {button(
              () => setCreating(true),
              'plus',
              'New version',
              'A copy to try ideas apart from main',
              !canCreateVersion(rows),
            )}
          </VersionRow>
        ) : null}
        {history.map((release, index) => (
          <VersionRow
            key={release.id}
            name={`v${release.version}`}
            detail={(index === 0 && playersProblem(players)) || versionDetail(release)}
            status={playersStatus(players, release, index === 0)}
            play={`${gamePath}?build=${encodeURIComponent(release.buildId)}`}
            open={open === release.id}
            onToggle={toggle(release.id)}
            onNavigate={onNavigate}
          >
            {index > 0 ? (
              <GlassButton
                size="sm"
                aria-label={`Roll back to v${release.version}`}
                onClick={() => setRollback(release)}
              >
                <Icon name="rollback" />
                Roll back
              </GlassButton>
            ) : null}
            <ReleaseChangelog releases={changelogReleases(history, index)} />
          </VersionRow>
        ))}
      </GlassUserList>
      <GlassUserList className="mf-versions-other" label="Previews and other versions">
        <PreviewsFold
          gameId={gameId}
          open={open === 'previews'}
          onToggle={toggle('previews')}
          onNavigate={onNavigate}
        />
        <VersionRow
          name="Other versions"
          detail={others.map(({ name }) => name).join(' · ')}
          open={open === 'other'}
          onToggle={toggle('other')}
        >
          {others.map((branch) => (
            <div key={branch.id}>
              {link(
                `${gamePath}?v=${encodeURIComponent(branch.id)}&mode=edit`,
                'edit',
                `Edit ${branch.name}`,
                AGENT_EDITS_REQUIRE_MAIN,
              )}
              {playLink(
                `${gamePath}?v=${encodeURIComponent(branch.id)}&mode=play`,
                `branch-${branch.id}`,
                branch.name,
                'Its newest build',
              )}
            </div>
          ))}
          {/* Merge, archive and the release log stay on the Versions screen. */}
          {link(`${gamePath}/versions`, 'versions', 'Manage versions')}
        </VersionRow>
      </GlassUserList>
      {rollback ? (
        <RollbackDialog
          gameId={gameId}
          release={rollback}
          onRolledBack={() => setRollback(undefined)}
          onClose={() => setRollback(undefined)}
        />
      ) : null}
      {publishing && game.data ? (
        <PublishDialog
          gameId={gameId}
          buildId={publishing}
          publicRepo={game.data.repoVisibility === 'public'}
          onPublished={() => setPublishing(undefined)}
          onClose={() => setPublishing(undefined)}
        />
      ) : null}
      {creating && main ? (
        <NewVersionDialog
          gameId={gameId}
          fromBranchId={main.id}
          suggestedNumber={others.length + 2}
          onCreated={(branchId) => {
            setCreating(false);
            onNavigate?.();
            navigate(`${gamePath}/versions?v=${encodeURIComponent(branchId)}`);
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}
