import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

import type { MemberJob } from '@ogm/contracts';

import { GlassButton, GlassOrb } from '../../components/glass';
import '../../components/glass/external-games-board.css';
import { Chat } from '../../features/build-chat/Chat';
import { gameJobsQueryKey, isTerminal } from '../../features/build-chat/jobs';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { answerOriginalUpdate } from '../../lib/notify/original-update';
import { untilAnswered, useCheckStands } from '../admin/last-answer';
import { integrationKey, integrations } from './integration-jobs';

type Source =
  | { imported: false }
  | { imported: true; title: string; fork: string; upstream?: string; importedRevision: string; verified: boolean };
type Revisions = { currentRevision: string; upstreamRevision: string };
/** The original is named here once it is known to be public. */
type Update = { upstream?: string } & (
  | { status: 'unknown' | 'unreadable' | 'upToDate'; ownerMustConnect?: boolean }
  | ({ status: 'available'; deferred?: boolean } & Revisions)
);
type Selection = Revisions & { idempotencyKey: string; jobId?: string };

/** Later or not yet: what was chosen here, and before that what the server remembers for this account. */
function useAnswer(
  gameId: string,
  userId: string | undefined,
  queryKey: unknown[],
  available?: Revisions & { deferred?: boolean },
) {
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<{ revision: string; deferred: boolean }>();
  const revision = available?.upstreamRevision;
  const send = (answer: 'later' | 'integrate') =>
    revision ? answerOriginalUpdate({ gameId, revision }, answer, userId) : Promise.resolve();
  const choose = (deferred: boolean) => revision && setChosen({ revision, deferred });
  return {
    deferred: Boolean(available && (chosen?.revision === revision ? chosen?.deferred : available.deferred)),
    later: () => {
      choose(true);
      send('later').then(
        () =>
          queryClient.setQueryData<Update>(queryKey, (data) =>
            data?.status === 'available' && data.upstreamRevision === revision ? { ...data, deferred: true } : data,
          ),
        () => setChosen(undefined),
      );
    },
    view: () => choose(false),
    /* The job itself holds the request, so a lost answer only brings the notice back. */
    integrating: () => void send('integrate').catch(() => {}),
  };
}

/** Integrate pressed on the notice: starts as soon as the screen offers that same revision. */
function useAskedOnNotice(ready: boolean, offered: string | undefined, start: () => void) {
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const asked = (state as { integrate?: unknown } | null)?.integrate;
  useEffect(() => {
    if (!asked || !ready) return;
    void navigate(pathname, { replace: true, state: null });
    if (asked === offered) start();
  }, [asked, ready, offered]);
}

const unreadable = (ownerMustConnect?: boolean) =>
  `The original can’t be read. If it is private, ${
    ownerMustConnect
      ? 'its owner must connect their GitHub account.'
      : 'ask an administrator to give the GitHub App access to it.'
  }`;

/** What stands for the name of an original that the server did not give with the source. */
function originalName({ data, isFetching }: { data?: Update; isFetching: boolean }): string {
  if (data?.upstream) return data.upstream;
  if (isFetching) return 'Checking…';
  /* Compared, and still without a name: it is private. */
  return data?.status === 'available' || data?.status === 'upToDate' ? 'Shown to the owner only' : 'Not known';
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
  const [selection, setSelection] = useState<Selection>();
  const previousActive = useRef<string>(undefined);
  const path = `/games/${encodeURIComponent(gameId)}`;
  const source = useQuery({
    queryKey: ['external-source', userId, sessionId, gameId],
    queryFn: () => api<Source>(`${path}/external-source`, { expectedUserId: userId }),
    enabled: Boolean(userId && gameId),
    refetchInterval: untilAnswered,
    retry: false,
  });
  // A refresh without an answer closes neither the screen nor the chat on it (#3825). Its key holds the account.
  const stands = useCheckStands(path, source, source.isSuccess);
  const info = stands && source.data?.imported ? source.data : undefined;
  const updateKey = ['external-update', userId, sessionId, gameId];
  const update = useQuery({
    queryKey: updateKey,
    queryFn: () => api<Update>(`${path}/upstream-update`, { expectedUserId: userId }),
    enabled: Boolean(info),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  });
  const jobs = useQuery({
    queryKey: [...gameJobsQueryKey(gameId), 'external', userId, sessionId],
    queryFn: () => api<{ jobs: MemberJob[] }>(`/jobs?gameId=${encodeURIComponent(gameId)}`, { expectedUserId: userId }),
    enabled: Boolean(info),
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
  const answer = useAnswer(gameId, userId, updateKey, available);
  const { deferred } = answer;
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
                    ? 'Up to date'
                    : update.data?.status === 'unreadable'
                      ? unreadable(update.data.ownerMustConnect)
                      : 'Update status unknown';
  const displayed = active ?? available;
  const upstream = info?.upstream ?? originalName(update);
  const openActive = () => {
    const selected = active ?? completed;
    if (selected) setSelection({ ...selected, jobId: selected.job.id, idempotencyKey: selected.job.idempotencyKey! });
  };
  const openNew = () => {
    if (!available) return;
    answer.integrating();
    setSelection({ ...available, idempotencyKey: integrationKey(gameId, available, known) });
  };
  const offered = available && !active && !completed ? available.upstreamRevision : undefined;
  useAskedOnNotice(jobs.isSuccess && !update.isPending && !update.isFetching, offered, openNew);
  const openRetry = () => {
    if (available) setSelection({ ...available, idempotencyKey: integrationKey(gameId, available, known, true) });
  };
  const caveat =
    completed && !active
      ? 'Review the chat and source before retrying'
      : 'Checks the declared pin, not integrated files';
  const short = (from: string, to: string) => `${from.slice(0, 7)} → ${to.slice(0, 7)}`;
  const actions: [string, () => void, boolean?][] = [];
  if (available && !deferred && !active && !completed && jobs.isSuccess)
    actions.push(['Later', answer.later], ['Integrate with an agent', openNew, true]);
  else if (deferred && !active && !completed && jobs.isSuccess) actions.push(['View update', answer.view]);
  else if (active) actions.push(['Open agent chat', openActive]);
  else if (completed) actions.push(['Retry', openRetry], ['Review finished integration', openActive]);
  else if (jobs.isError) actions.push(['Try again', () => void jobs.refetch()]);
  else if (update.isError && jobs.isSuccess) actions.push(['Try again', () => void update.refetch()]);
  return (
    <main className="g phone chat external-game" data-ogm-theme={selection ? 'dark' : undefined}>
      <div className="glows" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="top">
        <GlassOrb size="sm" material="canvas" className="orb sm" aria-label="Back" onClick={back}>
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </GlassOrb>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 className="h1">{selection ? 'Integrate update' : 'Source & updates'}</h1>
          {info && (
            <div className="sub">
              {info.title}
              {selection ? ` · ${short(selection.currentRevision, selection.upstreamRevision)}` : ''}
            </div>
          )}
        </div>
      </div>
      {info && selection ? (
        <div className="ex-chat external-chat">
          <Chat
            draft={{
              gameId,
              branchId: 'main',
              title: info.title,
              scopeKey: `upstream-${userId}-${selection.upstreamRevision}`,
              idempotencyKey: selection.idempotencyKey,
            }}
            openingRequest={openingRequest(selection, userId)}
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
      ) : (
        <div className="ex-content">
          {source.isError ? (
            <div className="sec" role="alert">
              <div className="sub">Could not load the game source.</div>
              <div className="ex-actions">
                <GlassButton size="sm" tone="ghost" className="btn sm ghost" onClick={() => void source.refetch()}>
                  Try again
                </GlassButton>
              </div>
            </div>
          ) : null}
          {source.isPending ? (
            <div className="sub" role="status">
              Loading…
            </div>
          ) : null}
          {source.isSuccess && !info ? (
            <div className="sub">Source information is unavailable for this game.</div>
          ) : null}
          {info ? (
            <>
              <section className="sec">
                <h2 className="cap">Upstream update</h2>
                <div className="pane tint ex-update" style={{ '--k': 'var(--blue)' } as CSSProperties} role="status">
                  <div className="ex-update-head">
                    <svg
                      viewBox="0 0 24 24"
                      width="22"
                      height="22"
                      fill="none"
                      stroke="var(--blue)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 15V4M7 9l5-5 5 5M5 20h14" />
                    </svg>
                    <span className="h3" title={caveat}>
                      {updateTitle}
                    </span>
                    {displayed && (
                      <span className="tag" title={`${displayed.currentRevision} → ${displayed.upstreamRevision}`}>
                        {/* The board's "v2.4 → v2.5"; upstream pins carry no version labels, so these are short revisions. */}
                        {short(displayed.currentRevision, displayed.upstreamRevision)}
                      </span>
                    )}
                  </div>
                  {actions.length ? (
                    <div className="ex-actions">
                      {actions.map(([label, onClick, primary]) => (
                        <GlassButton
                          key={label}
                          size="sm"
                          tone={primary ? 'info' : 'ghost'}
                          className={`btn sm ${primary ? 'info' : 'ghost'}`}
                          onClick={onClick}
                        >
                          {label}
                        </GlassButton>
                      ))}
                    </div>
                  ) : null}
                </div>
              </section>
              <SourceRows
                rows={[
                  ['Your fork', info.fork],
                  ['Upstream', upstream, info.verified ? undefined : `${upstream} · Unverified source record`],
                  ['Browser build', 'Not checked'],
                  ['Update monitoring', info.verified ? 'Once a day' : 'Unverified'],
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
            </>
          ) : null}
        </div>
      )}
    </main>
  );
}

/** Other editors can read the request, so it does not name the original, which may be private. */
function openingRequest(selection: Selection, userId?: string) {
  if (!userId || selection.jobId) return undefined;
  return {
    expectedUserId: userId,
    summary: `Integrate upstream update ${selection.currentRevision.slice(0, 7)} → ${selection.upstreamRevision.slice(0, 7)}`,
    text: `Review and integrate the upstream update for the original named in ogm.import-recipe.json from ${selection.currentRevision} to ${selection.upstreamRevision} into this existing game. Apply the gm-import-game source-review and rights-approval requirements; do not provision or register a new repository. Obtain fresh documented Executor approval for this exact revision before checking out upstream working files, copying source, or writing to GitHub. Integrate into upstream/source/, preserve local changes, verify the revision belongs to upstream history, check compatibility, and run the relevant checks. Advance the upstream revision in ogm.import-recipe.json only after a successful integration. If rights, approval, or compatibility blocks the work, report the blocker without advancing the pin.`,
  };
}

function SourceRows({ title, rows }: { title: string; rows: [string, string, string?][] }) {
  return (
    <section className="sec">
      <h2 className="cap">{title}</h2>
      <div className="ex-list">
        {rows.map(([label, value, tooltip = value]) => (
          <div key={label} className="row">
            <span className="t grow">{label}</span>
            <span className="ex-value" title={tooltip}>
              {value}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
