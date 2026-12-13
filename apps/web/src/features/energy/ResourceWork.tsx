import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ResourceGame, ResourceShare, ResourceTask } from '@ogm/contracts/browser';
import { Icon } from '../../components/Icon';
import { GlassMenuItem, GlassOrb, GlassPane, GlassTag, GlassWorkCard } from '../../components/glass';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import type { Round } from '../../routes/review/RoundReviews';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import { usePastTickets } from '../worker-builds/usePastTickets';
import { useWorkers } from '../worker-builds/useWorkers';
import './resource-work.css';

type WorkPeriod = { startsAt: string; resetsAt: string };
const ACTIVE_TICKET_STATES = new Set(['in-progress', 'rework', 'ci-wait', 'merging', 'human-review']);
const DESKTOP_RESOURCES = '(min-width: 1024px)';
const IMAGE_REQUESTS_PER_BATCH = 4;
const WORK_IMAGE_REFRESH_MS = 60_000;

function subscribeToLayout(listener: () => void) {
  const query = window.matchMedia?.(DESKTOP_RESOURCES);
  query?.addEventListener?.('change', listener);
  return () => query?.removeEventListener?.('change', listener);
}

export function useWideResourcesLayout() {
  return useSyncExternalStore(
    subscribeToLayout,
    () => window.matchMedia?.(DESKTOP_RESOURCES).matches ?? false,
    () => false,
  );
}

function percent(value: number | null) {
  if (value === null) return 'Unknown';
  if (value > 0 && value < 0.1) return '<0.1%';
  return `${Math.round(value * 10) / 10}%`;
}

export function ResourceAmount({ resource, value }: { resource: 'minerals' | 'gas'; value: number | null }) {
  const name = resource === 'minerals' ? 'Minerals' : 'Gas';
  return (
    <span className="resource-share" role="img" aria-label={`${name}: ${percent(value)}`}>
      <img src={`/resources/${resource}.svg`} width="18" height="18" alt="" />
      <span>{value === null ? '—' : percent(value)}</span>
    </span>
  );
}

export function Share({ mineralsPercent, gasPercent }: ResourceShare) {
  return (
    <>
      <ResourceAmount resource="minerals" value={mineralsPercent} />
      <ResourceAmount resource="gas" value={gasPercent} />
    </>
  );
}

export function ResourceDisclosure({
  title,
  detail,
  image,
  metrics,
  children,
}: {
  title: string;
  detail?: string;
  image?: string | null;
  metrics?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="resource-disclosure">
      <GlassWorkCard
        title={title}
        detail={detail}
        image={image}
        metrics={metrics}
        disclosure={{ expanded, controls: id, toggle: () => setExpanded((current) => !current) }}
      />
      <div id={id} hidden={!expanded}>
        {expanded && children}
      </div>
    </div>
  );
}

function Tasks({ tasks, label }: { tasks: ResourceTask[]; label: string }) {
  return (
    <ul className="ogm-glass-rows" aria-label={label}>
      {tasks.map((task) => (
        <li key={task.id}>
          <GlassWorkCard
            title={task.title}
            detail={task.detail}
            image={task.imageUrl}
            placeholderId={task.id}
            metrics={<Share {...task} />}
          />
        </li>
      ))}
    </ul>
  );
}

function linkedTickets(tasks: ResourceTask[]) {
  return new Set(tasks.flatMap(({ ticketIds }) => ticketIds ?? []));
}

function trackerTask(ticket: string, title: string, detail?: string): ResourceTask {
  return {
    id: `ticket:${ticket}`,
    ticketIds: [ticket],
    title,
    detail,
    imageUrl: null,
    mineralsPercent: null,
    gasPercent: null,
  };
}

function workerDetail(worker: WorkerBuild) {
  if ((worker.running || worker.state === 'in-progress') && worker.elapsedSeconds !== undefined) {
    return `Working ${Math.max(1, Math.floor(worker.elapsedSeconds / 60))} min`;
  }
  return worker.last;
}

function useTrackerWorkImages(
  game: ResourceGame,
  accountId: string | undefined,
  tasks: ResourceTask[],
  { enabled = true, refreshMissing = false }: { enabled?: boolean; refreshMissing?: boolean } = {},
) {
  // Ticket history includes answered rounds for shared editors and avoids the activity feed's page limit.
  const tickets = [...linkedTickets(tasks)].filter((ticket) => /^[1-9]\d*$/u.test(ticket)).sort();
  const query = useQuery({
    queryKey: ['resource-work-images', game.id, accountId, tickets],
    enabled: enabled && Boolean(accountId && tickets.length),
    queryFn: async ({ signal }) => {
      const images = new Map<string, string>();
      const history = `/games/${encodeURIComponent(game.id)}/review-rounds?includeGameplay=1&historyTicket=`;
      for (let index = 0; index < tickets.length; index += IMAGE_REQUESTS_PER_BATCH) {
        signal.throwIfAborted();
        await Promise.all(
          tickets.slice(index, index + IMAGE_REQUESTS_PER_BATCH).map(async (ticket) => {
            const result = await api<{ rounds: Round[] }>(`${history}${ticket}`, { signal }).catch(() => undefined);
            const still = result?.rounds
              .flatMap(({ media }) => media)
              .find((media) => media.kind === 'still' && media.role !== 'target' && media.url);
            if (still?.url) images.set(ticket, still.url);
          }),
        );
      }
      return images;
    },
    staleTime: WORK_IMAGE_REFRESH_MS,
    refetchInterval: ({ state }) =>
      refreshMissing && (state.data?.size ?? 0) < tickets.length ? WORK_IMAGE_REFRESH_MS : false,
    retry: false,
  });
  return tasks.map((task) => ({ ...task, imageUrl: query.data?.get(task.ticketIds?.[0] ?? '') ?? null }));
}

function PreviousWork({ game, history }: { game: ResourceGame; history: ReturnType<typeof usePastTickets> }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const { data: session } = useSession();
  const linked = linkedTickets(game.previous);
  const trackerOnly = history.tickets
    .filter(({ ticket }) => !linked.has(ticket))
    .map(({ ticket, title, closedAt }) =>
      trackerTask(
        ticket,
        title,
        `Shipped ${new Date(closedAt).toLocaleDateString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        })}`,
      ),
    );
  const trackerTasks = useTrackerWorkImages(game, session?.user.id, trackerOnly, { enabled: expanded });
  const tasks = [...game.previous, ...trackerTasks];
  const count = history.loading || history.error ? null : tasks.length;
  return (
    <div className="resource-work-section resource-work-previous">
      <GlassMenuItem
        className="ogm-resource-previous"
        aria-label={count === null ? 'Previous work' : `Previous work (${count})`}
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded((current) => !current)}
      >
        <span className="resource-work-grow">Previous work</span>
        {count !== null && <GlassTag className="ogm-resource-count">{count}</GlassTag>}
        <Icon name="caretDown" />
      </GlassMenuItem>
      <div id={id} hidden={!expanded}>
        {expanded &&
          (tasks.length ? (
            <Tasks tasks={tasks} label="Previous work" />
          ) : (
            <p>
              {history.loading
                ? 'Loading…'
                : history.error
                  ? 'Previous work unavailable'
                  : 'No work shipped this period'}
            </p>
          ))}
      </div>
    </div>
  );
}

function ResourceWorkPane({ children }: { children: ReactNode }) {
  return (
    <GlassPane className="ogm-resource-pane resource-work-pane">
      <div className="resource-work-pane-content">{children}</div>
    </GlassPane>
  );
}

export function GameWork({
  game,
  period,
  editor = false,
}: {
  game: ResourceGame;
  period?: WorkPeriod;
  editor?: boolean;
}) {
  const { data: session } = useSession();
  const workers = useWorkers(period ? [game] : [], game.id, session?.user.id, game.canReadActivity, 30_000);
  const history = usePastTickets(period ? [game] : [], session?.user.id);
  const linked = linkedTickets([...game.active, ...game.previous]);
  const activeCandidates = workers.activity.filter(
    ({ worker }) => worker.running || ACTIVE_TICKET_STATES.has(worker.state ?? ''),
  );
  const start = period ? Date.parse(period.startsAt) : 0;
  const end = period ? Math.min(Date.now(), Date.parse(period.resetsAt)) : 0;
  const activeByTicket = new Map(activeCandidates.map(({ worker }) => [worker.ticket, worker]));
  // The open and completed feeds refresh independently. A completion supersedes an older worker observation.
  const completed = history.tickets.filter(({ ticket, outcome, closedAt }) => {
    const closed = Date.parse(closedAt);
    const worker = activeByTicket.get(ticket);
    const newerWork =
      Date.parse(worker?.startedAt ?? '') > closed || Date.parse(worker?.trackerUpdatedAt ?? '') > closed;
    return outcome === 'Completed' && closed >= start && closed <= end && !newerWork;
  });
  const completedIds = new Set(completed.map(({ ticket }) => ticket));
  const activeWorkers = activeCandidates.filter(({ worker }) => !completedIds.has(worker.ticket));
  const trackerOnly = activeWorkers
    .filter(({ worker }) => !linked.has(worker.ticket))
    .map(({ worker }) => trackerTask(worker.ticket, worker.title, workerDetail(worker)));
  const trackerTasks = useTrackerWorkImages(game, session?.user.id, trackerOnly, { refreshMissing: true });
  const details = new Map(activeWorkers.map(({ worker }) => [worker.ticket, workerDetail(worker)]));
  const metered = game.active.map((task) => {
    const detail = task.ticketIds?.map((ticket) => details.get(ticket)).find(Boolean);
    return detail ? { ...task, detail } : task;
  });
  const active = [...metered, ...trackerTasks];
  const activeWork = (
    <div className="resource-work-section">
      <h2 className="resource-work-caption resource-work-inset">
        Working now <GlassTag className="ogm-resource-count">{active.length}</GlassTag>
      </h2>
      {active.length ? (
        <Tasks tasks={active} label="Active agents" />
      ) : (
        <p className="resource-work-empty">
          {workers.loading ? 'Loading…' : workers.error ? 'Active agents unavailable' : 'No agents working'}
        </p>
      )}
    </div>
  );
  const previousWork = <PreviousWork game={game} history={{ ...history, tickets: completed }} />;
  if (!editor)
    return (
      <div className="resource-work-section resource-work-detail">
        {activeWork}
        {previousWork}
      </div>
    );

  return (
    <div className="resource-work-panes">
      <ResourceWorkPane>
        <div className="resource-work-summary resource-work-inset">
          <span className="resource-work-caption resource-work-grow">This game, this period</span>
          <Share {...game} />
        </div>
        {activeWork}
      </ResourceWorkPane>
      <ResourceWorkPane>{previousWork}</ResourceWorkPane>
    </div>
  );
}

function recordedTaskCount(game: ResourceGame) {
  const count = game.active.length + game.previous.length;
  return `${count} recorded ${count === 1 ? 'task' : 'tasks'}`;
}

function GamePicker({ games, period }: { games: ResourceGame[]; period?: WorkPeriod }) {
  const wide = useWideResourcesLayout();
  const [pickedId, setPickedId] = useState<string>();
  const selected = games.find(({ id }) => id === pickedId) ?? (wide ? games[0] : undefined);
  const back = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const nextFocus = useRef<{ gameId: string } | 'back' | null>(null);

  useEffect(() => {
    const target = nextFocus.current;
    nextFocus.current = null;
    if (target === 'back') back.current?.focus();
    else if (target) {
      [...(list.current?.children ?? [])]
        .find((row) => row.getAttribute('data-resource-game') === target.gameId)
        ?.querySelector('button')
        ?.focus();
    }
  }, [pickedId, wide]);

  return (
    <div className="resource-work-panes">
      {(wide || !selected) && (
        <ResourceWorkPane>
          <h2 className="resource-work-caption resource-work-inset">This period by game</h2>
          <ul className="ogm-glass-rows" aria-label="Games" ref={list}>
            {games.map((game) => (
              <li key={game.id} data-resource-game={game.id}>
                <GlassWorkCard
                  variant="game"
                  title={game.title}
                  image={game.imageUrl}
                  detail={recordedTaskCount(game)}
                  progress={game.mineralsPercent}
                  metrics={<Share {...game} />}
                  selected={wide ? selected?.id === game.id : undefined}
                  onSelect={() => {
                    if (!wide) nextFocus.current = 'back';
                    setPickedId(game.id);
                  }}
                />
              </li>
            ))}
          </ul>
        </ResourceWorkPane>
      )}
      {selected && (
        <ResourceWorkPane>
          <div className="resource-work-summary resource-work-crumb">
            {!wide && (
              <GlassOrb
                size="sm"
                ref={back}
                aria-label="All games"
                data-resource-back
                onClick={() => {
                  nextFocus.current = { gameId: selected.id };
                  setPickedId(undefined);
                }}
              >
                <Icon name="caretLeft" />
              </GlassOrb>
            )}
            <h2 className="resource-work-game-title resource-work-grow">{selected.title}</h2>
            <Share {...selected} />
          </div>
          <GameWork key={selected.id} game={selected} period={period} />
        </ResourceWorkPane>
      )}
    </div>
  );
}

export function GameUsage({
  games,
  period,
  context = false,
}: {
  games: ResourceGame[];
  period?: WorkPeriod;
  context?: boolean;
}) {
  if (context && games.length) return <GamePicker games={games} period={period} />;
  return games.length ? (
    <ul className="ogm-glass-rows" aria-label="Games">
      {games.map((game) => (
        <li key={game.id}>
          <ResourceDisclosure title={game.title} image={game.imageUrl} metrics={<Share {...game} />}>
            <GameWork game={game} period={period} />
          </ResourceDisclosure>
        </li>
      ))}
    </ul>
  ) : (
    <p>No games with resource activity</p>
  );
}
