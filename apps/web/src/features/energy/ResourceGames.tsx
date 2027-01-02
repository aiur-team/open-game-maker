import { useResourceContexts } from './api';
import { PreviousWork, ResourcesError, ResourceValues, WorkingNow } from './ResourceRows';

/** Resources from a game's editor (Resources.dc.html:41-60): that game's share of this period, then its tasks. */
export function ResourceGameWork({ gameId, wide }: { gameId: string; wide: boolean }) {
  const resources = useResourceContexts();
  const col = wide ? 'rs-col rows pane' : 'rs-col rows';
  if (resources.isPending) return <div className="sub">Loading…</div>;
  if (resources.isError) return <ResourcesError error={resources.error} />;
  const game = resources.data.games.find(({ id }) => id === gameId);
  return (
    <>
      <div className={col}>
        <div className="rs-tot">
          <span className="cap">This game, this period</span>
          <ResourceValues share={game ?? {}} stacked={false} />
        </div>
        <WorkingNow tasks={game?.active ?? []} />
      </div>
      <div className={col}>
        <PreviousWork tasks={game?.previous ?? []} />
      </div>
    </>
  );
}
