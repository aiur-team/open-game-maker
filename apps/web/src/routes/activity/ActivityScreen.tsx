import { useLayoutEffect, useRef, useState } from 'react';
import { useQueries, useQueryClient, type Query } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import { blobUrl } from '../../lib/blob-url';
import type { MemberJob } from '@ogm/contracts';
import type { TicketDetailView } from '../../features/worker-builds/TicketDetail';
import type { Round } from '../review/RoundReviews';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { Icon } from '../../components/Icon';
import {
  GlassButton,
  GlassEmptyState,
  GlassOrb,
  GlassPane,
  GlassPinnedNav,
  GlassSegmented,
  GlassSelect,
} from '../../components/glass';
import { activateGlassOnEnter } from '../../components/glass/activation';
import { isTerminal } from '../../features/build-chat/jobs';
import { openConversation } from '../../features/build-chat/conversation';
import { TicketConversation, type ConversationTarget } from '../../features/worker-builds/TicketConversation';
import { parseTicketLink, ticketLinkTarget } from '../../features/worker-builds/ticket-link';
import { BuildOrder } from '../../features/worker-builds/BuildOrder';
import { usePastTickets } from '../../features/worker-builds/usePastTickets';
import { useWorkers } from '../../features/worker-builds/useWorkers';
import { useBuildOrder } from '../../features/worker-builds/useBuildOrder';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import { ActivityWorkViews, useActivityDesktop, type ActivityEntry } from './ActivityViews';
import { activityTime, activityWithPlan } from './activity-order';
import { ActivityTimeline } from './ActivityTimeline';
import { jobBucket, useActivityGames, useActivityJobs, workerBucket } from './useActivityGames';
import './activity.css';

export function ActivityScreen() {
  const { session, creatorId, admin, allGames, jobs, games } = useActivityGames();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const requestedGame = params.get('game');
  const scope = requestedGame ?? 'all';
  const requestedView = params.get('view');
  const view =
    requestedView === 'kanban' || requestedView === 'gantt' || requestedView === 'build' ? requestedView : 'list';
  const pendingParams = useRef(params);
  useLayoutEffect(() => {
    pendingParams.current = params;
  }, [params]);
  const updateParams = (change: (next: URLSearchParams) => void) => {
    // The view and the native game picker can both change before the router commits its next render.
    const next = new URLSearchParams(pendingParams.current);
    change(next);
    pendingParams.current = next;
    navigate(
      { search: next.toString(), hash: next.has('ticket') ? location.hash : '' },
      { replace: true, state: location.state },
    );
  };
  const changeParam = (key: 'game' | 'view', value: string) => {
    updateParams((next) => {
      if ((key === 'game' && value === 'all') || (key === 'view' && value === 'list')) next.delete(key);
      else next.set(key, value);
    });
  };
  const scopeReady = !jobs.isLoading && !(admin && allGames.isLoading);
  const effectiveScope = scope !== 'all' && scopeReady && !games.some((game) => game.id === scope) ? 'all' : scope;
  const scopedGames = effectiveScope === 'all' ? games : games.filter((game) => game.id === effectiveScope);
  const scopedGameId = scopedGames.length === 1 ? scopedGames[0]?.id : undefined;
  const desktop = useActivityDesktop();
  const [selection, setSelection] = useState<string>();
  const build = useBuildOrder(view === 'list' || view === 'kanban' ? scopedGameId : undefined, creatorId, undefined);
  const workers = useWorkers(scopedGames, undefined, creatorId, true);
  const past = usePastTickets(scopedGames, creatorId);
  const [artifactPages, setArtifactPages] = useState(1);
  const roundRequests = scopedGames.flatMap((game) =>
    Array.from({ length: artifactPages }, (_, page) => ({ gameId: game.id, page })),
  );
  const artifacts = useQueries({
    queries: roundRequests.map(({ gameId, page }) => ({
      queryKey: ['activity-artifacts', creatorId, gameId, page],
      enabled: Boolean(creatorId),
      queryFn: () =>
        api<{ rounds: Round[] }>(
          `/games/${encodeURIComponent(gameId)}/review-rounds?includeGameplay=1&activity=1&activityOffset=${page * 20}`,
        ),
      retry: false,
      refetchInterval: workers.activity.length > 0 ? 60_000 : 300_000,
    })),
  });
  const { adminJobs, list: activityJobs } = useActivityJobs(scopedGames, { session, creatorId, allGames, jobs });
  const [picked, setConversation] = useState<{
    owner: string;
    target: ConversationTarget;
    initialTab?: 'reviews';
  }>();
  const scopedJobs = creatorId ? activityJobs.filter((job) => scopedGames.some((game) => game.id === job.gameId)) : [];
  const tickets = [
    ...workers.activity.map(({ gameId, worker }) => ({ gameId, ticket: worker.ticket })),
    ...past.tickets.map(({ gameId, ticket }) => ({ gameId, ticket })),
  ];
  const uniqueTickets = [...new Map(tickets.map((entry) => [`${entry.gameId}:${entry.ticket}`, entry])).values()];
  const ticketKeys = new Set(uniqueTickets.map((entry) => `${entry.gameId}:${entry.ticket}`));
  const jobsWithoutTicket = scopedJobs.filter(
    (job) => job.aiurIssueNumber == null || !ticketKeys.has(`${job.gameId}:${job.aiurIssueNumber}`),
  );
  const jobRows = jobsWithoutTicket.filter((job) => !isTerminal(job.state));
  const closedJobs = jobsWithoutTicket.filter((job) => isTerminal(job.state));
  const visibleTickets = uniqueTickets.slice(0, artifactPages * 3);
  const detailQueries = useQueries({
    queries: visibleTickets.map(({ gameId, ticket }) => ({
      queryKey: ['activity-ticket-detail', creatorId, gameId, ticket],
      enabled: Boolean(creatorId),
      queryFn: () =>
        api<TicketDetailView>(
          `/games/${encodeURIComponent(gameId)}/tickets/${encodeURIComponent(ticket)}/detail?activity=1`,
        ),
      refetchInterval: (query: Query<TicketDetailView>) =>
        query.state.status === 'error' || query.state.data?.running || query.state.data?.mediaPending
          ? 15_000
          : 300_000,
      retry: false,
    })),
  });
  // A link names a ticket (#2275); its title comes from the lists once they load.
  const link = parseTicketLink(params.get('ticket'), location.hash);
  const linkedTitle =
    link &&
    [...workers.activity.map(({ gameId, worker }) => ({ gameId, ...worker })), ...past.tickets].find(
      (item) => item.gameId === link.source && item.ticket === link.ticket,
    )?.title;
  const conversation: typeof picked =
    picked ??
    (link && creatorId
      ? { owner: creatorId, target: ticketLinkTarget(link, linkedTitle ?? `#${link.ticket}`) }
      : undefined);
  const closeConversation = () => {
    setConversation(undefined);
    if (link) updateParams((next) => next.delete('ticket'));
  };
  const openTicket = (gameId: string, ticket: string, title: string, initialTab?: 'reviews') => {
    if (!creatorId) return;
    const job =
      initialTab === 'reviews'
        ? undefined
        : scopedJobs.find(
            (job) => job.gameId === gameId && job.aiurIssueNumber != null && String(job.aiurIssueNumber) === ticket,
          );
    if (job) openConversation(job.id);
    else setConversation({ owner: creatorId, target: { gameId, ticket, title }, initialTab });
  };
  const cardMedia = new Map<
    string,
    {
      image?: string;
      time?: number;
      question?: string | null;
      review?: boolean;
      issueUrl?: string | null;
      worker?: { state?: string; percent: number | null };
    }
  >();
  const updateCardMedia = (
    key: string,
    image: string | undefined,
    at: string | null | undefined,
    detail: { question?: string | null; review?: boolean; issueUrl?: string | null },
  ) => {
    const previous = cardMedia.get(key);
    const time = activityTime(at);
    const useImage = image && (!previous?.image || (time ?? 0) > (previous.time ?? 0));
    cardMedia.set(key, {
      image: useImage ? image : previous?.image,
      time: useImage ? time : previous?.time,
      question: detail.question ?? previous?.question,
      review: detail.review || previous?.review,
      issueUrl: detail.issueUrl ?? previous?.issueUrl,
    });
  };
  artifacts.forEach((query, index) => {
    if (query.isError) return;
    const gameId = roundRequests[index]!.gameId;
    for (const round of query.data?.rounds ?? []) {
      const pending = !round.superseded && !round.verdict;
      const still = round.media.find((item) => item.kind === 'still' && item.role !== 'target');
      updateCardMedia(`${gameId}:${round.ticket}`, still?.id ? blobUrl(still.id) : still?.url, round.postedAt, {
        review: pending,
        question: pending ? round.question : undefined,
      });
    }
  });
  detailQueries.forEach((query, index) => {
    if (query.isError || !query.data) return;
    const { gameId, ticket } = visibleTickets[index]!;
    const key = `${gameId}:${ticket}`;
    updateCardMedia(key, undefined, undefined, { issueUrl: query.data.issueUrl });
    for (const media of query.data.media) {
      if (media.kind === 'image') updateCardMedia(key, blobUrl(media.blobId), media.capturedAt, {});
    }
  });
  const jobEntry = (job: MemberJob, completed: boolean): ActivityEntry => ({
    gameId: job.gameId,
    key: job.id,
    ticket: job.aiurIssueNumber == null ? undefined : String(job.aiurIssueNumber),
    title: job.plan.title,
    bucket: completed ? 'closed' : jobBucket(job),
    status: completed
      ? job.state === 'done'
        ? 'Done'
        : job.state === 'cancelled'
          ? 'Cancelled'
          : 'Failed'
      : jobStatus(job),
    percent: job.progressPercent,
    queuePosition: job.position,
    start: activityTime(job.createdAt),
    end: activityTime(completed ? job.terminalAt : job.updatedAt),
    open: () => openConversation(job.id),
  });
  const live: ActivityEntry[] = [
    ...workers.activity.map(({ gameId, worker }): ActivityEntry => {
      const started = activityTime(worker.startedAt);
      const key = `${gameId}:${worker.ticket}`;
      const card = cardMedia.get(key);
      const bucket = workerBucket(worker);
      return {
        gameId,
        key,
        ticket: worker.ticket,
        title: worker.title,
        bucket,
        status: workerStatus(worker.state),
        boardColumn: worker.state === 'parked' ? 'backlog' : undefined,
        percent: worker.percent,
        image: card?.image,
        issueUrl: card?.issueUrl,
        note: card?.question ?? worker.last,
        start: started,
        end:
          started === undefined || worker.elapsedSeconds === undefined
            ? undefined
            : started + worker.elapsedSeconds * 1000,
        review:
          bucket === 'you' && card?.review
            ? () => openTicket(gameId, worker.ticket, worker.title, 'reviews')
            : undefined,
        open: () => openTicket(gameId, worker.ticket, worker.title),
      };
    }),
    ...jobRows.map((job) => jobEntry(job, false)),
  ];
  const closed: ActivityEntry[] = [
    ...closedJobs.map((job) => jobEntry(job, true)),
    ...past.tickets.map((ticket): ActivityEntry => {
      const key = `${ticket.gameId}:${ticket.ticket}`;
      const card = cardMedia.get(key);
      return {
        gameId: ticket.gameId,
        key,
        ticket: ticket.ticket,
        title: ticket.title,
        bucket: 'closed',
        status: ticket.outcome === 'Completed' ? 'Done' : ticket.outcome,
        percent: ticket.outcome === 'Completed' ? 100 : undefined,
        image: card?.image,
        issueUrl: card?.issueUrl ?? ticket.url,
        end: activityTime(ticket.closedAt),
        canPlay: ticket.outcome === 'Completed' && jobs.games.some((game) => game.id === ticket.gameId && game.live),
        open: () => openTicket(ticket.gameId, ticket.ticket, ticket.title),
      };
    }),
  ];
  const gameNames = new Map(scopedGames.map(({ id, title }) => [id, title]));
  // The feeds refresh independently. Keep a confirmed completion until a later run starts.
  const workByKey = new Map(closed.map((entry) => [entry.key, entry]));
  for (const entry of live) {
    const completed = workByKey.get(entry.key);
    if (!completed || (entry.start != null && completed.end != null && entry.start > completed.end)) {
      workByKey.set(entry.key, entry);
    }
  }
  const allWork = [...live, ...closed];
  const work = allWork.filter((entry) => workByKey.get(entry.key) === entry);
  if (view === 'build') {
    for (const { gameId, worker } of workers.activity) {
      const key = `${gameId}:${worker.ticket}`;
      cardMedia.set(key, { ...cardMedia.get(key), worker });
    }
  }
  const order = build.document;
  const orderedWork = order && scopedGameId ? activityWithPlan(work, order, scopedGameId, openTicket) : work;
  const presentEntry = (entry: ActivityEntry) => ({
    ...entry,
    image: entry.image ?? cardMedia.get(entry.key)?.image,
    gameTitle: scopedGames.length > 1 ? gameNames.get(entry.gameId) : undefined,
  });
  const entries = orderedWork.map(presentEntry);
  const timelineHistory =
    view === 'gantt'
      ? allWork
          .filter((entry) => workByKey.get(entry.key) !== entry)
          .map((entry) =>
            presentEntry({ ...entry, key: `${entry.key}:${entry.bucket === 'closed' ? 'completed' : 'previous-run'}` }),
          )
      : [];
  const scopedGame = games.find((game) => game.id === requestedGame);
  const loading = jobs.isLoading || workers.loading || past.loading || (admin && allGames.isLoading) || build.loading;
  const failedGames = scopedGames.filter((game) => workers.failed?.includes(game.id));
  const otherError =
    past.error ||
    artifacts.some((query) => query.isError) ||
    detailQueries.some((query) => query.isError) ||
    adminJobs.isError ||
    jobs.isError ||
    allGames.isError ||
    build.error;
  const retry = () => void queryClient.refetchQueries({ type: 'active' });
  const moreArtifacts =
    visibleTickets.length < uniqueTickets.length ||
    artifacts.some(
      (query, index) => roundRequests[index]?.page === artifactPages - 1 && (query.data?.rounds.length ?? 0) === 20,
    );
  return (
    <div className="activity-screen" data-view={view} onKeyDown={activateGlassOnEnter}>
      <GlowBackdrop presentation="canvas" />
      <GlassPinnedNav className="activity-header">
        <GlassOrb
          aria-label="Back"
          onClick={() =>
            navigate(
              location.state?.fromAdmin === true
                ? '/admin'
                : location.state?.activityBack === 'games'
                  ? '/all'
                  : '/settings',
            )
          }
        >
          <Icon name="caretLeft" />
        </GlassOrb>
        <h1>Activity</h1>
        {creatorId && (
          <div className="activity-toolbar">
            {games.length > 0 && (
              <GlassSelect
                appearance="scope"
                image={scopedGame?.coverUrl}
                aria-label="Game"
                value={effectiveScope}
                onChange={(event) => changeParam('game', event.target.value)}
              >
                <option value="all">All my games</option>
                {games.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </GlassSelect>
            )}
            <GlassSegmented
              appearance="icons"
              label="View"
              spatialFocus="initial"
              value={view}
              onValueChange={(value) => changeParam('view', value)}
              options={ACTIVITY_VIEWS}
            />
          </div>
        )}
      </GlassPinnedNav>
      {creatorId && (
        <div className="activity-content">
          {loading && <p role="status">Loading activity…</p>}
          {failedGames.map((game) => (
            <ActivityError key={game.id} text={`${game.title} didn’t load`} onRetry={retry} />
          ))}
          {otherError && <ActivityError text="Some activity is unavailable" onRetry={retry} />}
          {!loading && !otherError && failedGames.length === 0 && entries.length === 0 && view === 'list' && (
            <GlassEmptyState message="Nothing running" icon={<Icon name="check" />} />
          )}
          {view === 'gantt' ? (
            <ActivityTimeline
              key={effectiveScope}
              games={scopedGames}
              creatorId={creatorId}
              entries={[...entries, ...timelineHistory]}
              media={cardMedia}
              openTicket={openTicket}
              desktop={desktop}
              selection={selection}
              onSelection={setSelection}
            />
          ) : view === 'build' ? (
            scopedGameId ? (
              <BuildOrder
                key={scopedGameId}
                gameId={scopedGameId}
                creatorId={creatorId}
                presentation="activity"
                activityMedia={cardMedia}
                activityDesktop={desktop}
                onActivityTicket={openTicket}
              />
            ) : (
              !loading && (
                <GlassEmptyState
                  message={scopedGames.length ? 'Choose a game to view its build order' : 'Build order unavailable'}
                  icon={<Icon name="activityBuildOrder" />}
                />
              )
            )
          ) : (
            (entries.length > 0 || (view === 'kanban' && !loading)) && (
              <ActivityWorkViews
                entries={entries}
                title={
                  scopedGame?.title ?? (scopedGames.length === 1 ? scopedGames[0]?.title : undefined) ?? 'All my games'
                }
                board={view === 'kanban'}
                order={build.document}
                desktop={desktop}
                selection={
                  link && entries.find((entry) => entry.gameId === link.source && entry.ticket === link.ticket)?.key
                }
              />
            )
          )}
          {view === 'list' && entries.length > 0 && moreArtifacts && (
            <GlassButton onClick={() => setArtifactPages((pages) => pages + 1)}>More artifacts</GlassButton>
          )}
          {conversation &&
            conversation.owner === creatorId &&
            ('source' in conversation.target ||
              scopedGames.some(
                (game) => 'gameId' in conversation.target && game.id === conversation.target.gameId,
              )) && (
              <TicketConversation
                key={`${'source' in conversation.target ? `core:${conversation.target.daemon ?? 'core'}` : conversation.target.gameId}:${conversation.target.ticket}`}
                ticket={conversation.target}
                creatorId={creatorId}
                showArtifacts
                initialTab={conversation.initialTab}
                onClose={closeConversation}
              />
            )}
        </div>
      )}
    </div>
  );
}

const ACTIVITY_VIEWS = [
  { value: 'list', label: <Icon name="activityList" />, ariaLabel: 'List' },
  { value: 'kanban', label: <Icon name="activityBoard" />, ariaLabel: 'Board' },
  { value: 'gantt', label: <Icon name="activityTimeline" />, ariaLabel: 'Timeline' },
  { value: 'build', label: <Icon name="activityBuildOrder" />, ariaLabel: 'Build order' },
];

const workerStatus = (state: string | undefined) =>
  state === 'human-review'
    ? 'Needs you'
    : state === 'parked'
      ? 'Parked'
      : state === 'error'
        ? 'Stopped'
        : state === 'ci-wait'
          ? 'Waiting for checks'
          : state === 'todo'
            ? 'Queued'
            : 'Working';

const jobStatus = (job: MemberJob) =>
  job.stage === 'paused' || job.stage === 'out_of_budget'
    ? 'Paused'
    : job.stage === 'parked'
      ? 'Parked'
      : jobBucket(job) === 'next'
        ? 'Queued'
        : 'Working';

function ActivityError({ text, onRetry }: { text: string; onRetry(): void }) {
  return (
    <GlassPane className="activity-error" role="alert">
      <Icon name="bug" />
      <span>{text}</span>
      <GlassOrb size="sm" aria-label="Retry" onClick={onRetry}>
        <Icon name="replay" />
      </GlassOrb>
    </GlassPane>
  );
}
