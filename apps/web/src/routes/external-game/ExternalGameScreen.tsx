import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';

import type { MemberJob } from '@ogm/contracts';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb, GlassPane, GlassPinnedNav, GlassRow, GlassTag } from '../../components/glass';
import { Chat } from '../../features/build-chat/Chat';
import { gameJobsQueryKey, isTerminal } from '../../features/build-chat/jobs';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import kit from '../glass-kit.module.css';
import '../../components/glass/user-list.css';
import { integrationKey, integrations } from './integration-jobs';
import './external-game.css';

type Source =
  | { imported: false }
  | { imported: true; title: string; fork: string; upstream: string; importedRevision: string; verified: boolean };
type Revisions = { currentRevision: string; upstreamRevision: string };
type Update = { status: 'unknown' | 'upToDate' } | ({ status: 'available' } & Revisions);
type Selection = Revisions & { idempotencyKey: string; jobId?: string };

function readDeferred(key: string): string | undefined {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    const deferred = value && typeof value === 'object' && 'deferred' in value ? value.deferred : undefined;
    return typeof deferred === 'string' && /^[a-f0-9]{40}$/u.test(deferred) ? deferred : undefined;
  } catch {
    return undefined;
  }
}

function saveDeferred(key: string, deferred?: string) {
  try {
    localStorage.setItem(key, JSON.stringify({ deferred }));
  } catch {
    /* Storage is optional. */
  }
}

export function ExternalGameScreen() {
  const { gameId = '' } = useParams();
  const { data: session } = useSession();
  const userId = session?.user.id;
  const sessionId = session?.session?.id;
  return (
    <ExternalGameContent
      key={JSON.stringify([userId, sessionId, gameId])}
      gameId={gameId}
      userId={userId}
      sessionId={sessionId}
    />
  );
}

function ExternalGameContent({ gameId, userId, sessionId }: { gameId: string; userId?: string; sessionId?: string }) {
  const navigate = useNavigate();
  const storageKey = JSON.stringify(['external-game', userId, gameId]);
  const [deferredRevision, setDeferredRevision] = useState(() => readDeferred(storageKey));
  const [selection, setSelection] = useState<Selection>();
  const previousActive = useRef<string>(undefined);
  const path = `/games/${encodeURIComponent(gameId)}`;
  const source = useQuery({
    queryKey: ['external-source', userId, sessionId, gameId],
    queryFn: () => api<Source>(`${path}/external-source`, { expectedUserId: userId }),
    enabled: Boolean(userId && gameId),
    retry: false,
  });
  const update = useQuery({
    queryKey: ['external-update', userId, sessionId, gameId],
    queryFn: () => api<Update>(`${path}/upstream-update`, { expectedUserId: userId }),
    enabled: source.isSuccess && source.data.imported,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  });
  const jobs = useQuery({
    queryKey: [...gameJobsQueryKey(gameId), 'external', userId, sessionId],
    queryFn: () => api<{ jobs: MemberJob[] }>(`/jobs?gameId=${encodeURIComponent(gameId)}`, { expectedUserId: userId }),
    enabled: source.isSuccess && source.data.imported,
    retry: false,
    refetchInterval: (query) => (query.state.data?.jobs.some((job) => !isTerminal(job.state)) ? 30_000 : false),
  });
  const known = integrations(jobs.data?.jobs ?? [], gameId);
  const active = known.find(({ job }) => !isTerminal(job.state));
  const selectedJob = known.find(({ job }) => job.id === selection?.jobId)?.job;
  useEffect(() => {
    if (previousActive.current && !active && jobs.isSuccess) void update.refetch();
    previousActive.current = active?.job.id;
  }, [active?.job.id, jobs.isSuccess, update.refetch]);
  const available = !update.isError && update.data?.status === 'available' ? update.data : undefined;
  const completed =
    available &&
    known.find(
      ({ job, currentRevision, upstreamRevision }) =>
        job.state === 'done' &&
        currentRevision === available.currentRevision &&
        upstreamRevision === available.upstreamRevision,
    );
  const info = source.data?.imported && !source.isError ? source.data : undefined;
  const deferred = Boolean(available && deferredRevision === available.upstreamRevision);
  const setDeferred = (revision?: string) => {
    setDeferredRevision(revision);
    saveDeferred(storageKey, revision);
  };
  const back = () =>
    selection
      ? setSelection(undefined)
      : navigate(`/all?spotlight=${encodeURIComponent(gameId)}`, { state: { restoreCog: gameId } });
  const updateTitle = active
    ? 'Integration in progress'
    : completed
      ? 'Integration finished; source not yet confirmed'
      : jobs.isPending
        ? 'Checking integration…'
        : jobs.isError
          ? 'Could not load integration'
          : update.isError
            ? 'Could not check for updates'
            : update.isPending
              ? 'Checking for updates…'
              : deferred
                ? 'Update saved for later'
                : available
                  ? 'Update available'
                  : update.data?.status === 'upToDate'
                    ? 'No update found for the declared pin'
                    : 'Update status unknown';
  const displayed = active ?? available;
  const openActive = () => {
    const selected = active ?? completed;
    if (selected) setSelection({ ...selected, jobId: selected.job.id, idempotencyKey: selected.job.idempotencyKey! });
  };
  const openNew = () => {
    if (available) setSelection({ ...available, idempotencyKey: integrationKey(gameId, available, known) });
  };
  const openRetry = () => {
    if (available) setSelection({ ...available, idempotencyKey: integrationKey(gameId, available, known, true) });
  };
  return (
    <main className={`${kit.g} external-game`}>
      <div className={kit.glows} aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <GlassPinnedNav className="external-head">
        <GlassOrb size="sm" aria-label="Back" onClick={back}>
          <Icon name="caretLeft" />
        </GlassOrb>
        <div>
          <h1>{selection ? 'Integrate update' : 'Source & updates'}</h1>
          {info && (
            <p>
              {info.title}
              {selection
                ? ` · ${selection.currentRevision.slice(0, 7)} → ${selection.upstreamRevision.slice(0, 7)}`
                : ''}
            </p>
          )}
        </div>
      </GlassPinnedNav>
      {source.isError ? (
        <div role="alert">
          <p>Could not load the game source.</p>
          <GlassButton size="sm" tone="ghost" onClick={() => void source.refetch()}>
            Try again
          </GlassButton>
        </div>
      ) : null}
      {source.isPending ? <p role="status">Loading…</p> : null}
      {source.isSuccess && !info ? <p>Source information is unavailable for this game.</p> : null}
      {info && selection ? (
        <div className="external-chat">
          <Chat
            draft={{
              gameId,
              branchId: 'main',
              title: info.title,
              scopeKey: `upstream-${userId}-${selection.upstreamRevision}`,
              idempotencyKey: selection.idempotencyKey,
              initialDraft: `Review and integrate the upstream update for ${info.upstream} from ${selection.currentRevision} to ${selection.upstreamRevision} into this existing game. Apply the gm-import-game source-review and rights-approval requirements; do not provision or register a new repository. Obtain fresh documented Executor approval for this exact revision before checking out upstream working files, copying source, or writing to GitHub. Integrate into upstream/source/, preserve local changes, verify the revision belongs to upstream history, check compatibility, and run the relevant checks. Advance the upstream revision in ogm.import-recipe.json only after a successful integration. If rights, approval, or compatibility blocks the work, report the blocker without advancing the pin.`,
            }}
            jobId={selection.jobId}
            job={selectedJob}
            heading={false}
            onBack={back}
            onAdmitted={(id) => {
              setSelection((current) => current && { ...current, jobId: id });
              void jobs.refetch();
            }}
          />
        </div>
      ) : info ? (
        <div className="external-content">
          <section className="external-section">
            <h2>Upstream update</h2>
            <GlassPane tint="info" className="external-update" role="status">
              <div className="external-update-head">
                <Icon name="fork" />
                <strong>{updateTitle}</strong>
                {displayed && (
                  <GlassTag>
                    {displayed.currentRevision.slice(0, 7)} → {displayed.upstreamRevision.slice(0, 7)}
                  </GlassTag>
                )}
              </div>
              <p>
                Checks compare the declared recipe pin in this host’s checkout, which may lag remote main; they do not
                verify integrated files. Results can be cached for 15 minutes. Private upstreams cannot currently be
                checked.
              </p>
              {available && !deferred && !active && !completed && jobs.isSuccess && !jobs.isError ? (
                <div className="external-actions">
                  <GlassButton size="sm" tone="ghost" onClick={() => setDeferred(available.upstreamRevision)}>
                    Later
                  </GlassButton>
                  <GlassButton size="sm" tone="info" onClick={openNew}>
                    Integrate with an agent
                  </GlassButton>
                </div>
              ) : null}
              {deferred && !active && !completed && jobs.isSuccess ? (
                <GlassButton size="sm" tone="ghost" onClick={() => setDeferred()}>
                  View update
                </GlassButton>
              ) : null}
              {active || completed ? (
                <GlassButton size="sm" tone="ghost" onClick={openActive}>
                  {active ? 'Open agent chat' : 'Review finished integration'}
                </GlassButton>
              ) : null}
              {completed && !active ? (
                <>
                  <p>
                    The source is unverified. Review the finished conversation and remote source before starting another
                    job.
                  </p>
                  <GlassButton size="sm" tone="ghost" onClick={openRetry}>
                    Retry integration
                  </GlassButton>
                </>
              ) : null}
              {jobs.isError ? (
                <GlassButton size="sm" tone="ghost" onClick={() => void jobs.refetch()}>
                  Try again
                </GlassButton>
              ) : null}
              {update.isError && !active && jobs.isSuccess ? (
                <GlassButton size="sm" tone="ghost" onClick={() => void update.refetch()}>
                  Try again
                </GlassButton>
              ) : null}
              {!active && jobs.isSuccess && !update.isError && !update.isPending && !available ? (
                <GlassButton size="sm" tone="ghost" onClick={() => void update.refetch()}>
                  Refresh status
                </GlassButton>
              ) : null}
            </GlassPane>
          </section>
          <SourceRows
            rows={[
              ['Your fork', info.fork],
              ['Upstream', `${info.upstream}${info.verified ? '' : ' · Unverified'}`],
              ['Browser build', 'Not checked'],
              ['Update monitoring', 'Unverified'],
            ]}
            title="Source"
          />
          <SourceRows
            rows={[
              ['OGM controller layer', 'Not checked'],
              ['Cloud saves', 'Not checked'],
              ['Online rooms', 'Not checked'],
              ['Edit mode', 'Not checked'],
            ]}
            title="Adapter coverage"
          />
        </div>
      ) : null}
    </main>
  );
}

function SourceRows({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <section className="external-section">
      <h2>{title}</h2>
      <ul className="external-list ogm-user-list">
        {rows.map(([label, value]) => (
          <li key={label}>
            <GlassRow className="ogm-user-row">
              <span>{label}</span>
              <span title={value}>{value}</span>
            </GlassRow>
          </li>
        ))}
      </ul>
    </section>
  );
}
