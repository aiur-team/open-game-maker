import { GlassBoardButton } from '../../components/glass';
import type { PlaceholderLook } from '../../components/glass';
import { useState } from 'react';
import type { ResourceGame } from '@ogm/contracts/browser';
import { apiMediaProps } from '../../lib/api/origin';
import { useResourceContexts } from './api';
import {
  DrillHeading,
  Placeholder,
  PreviousWork,
  ResourcesError,
  ResourceValues,
  rowLooks,
  TaskSections,
  WorkingNow,
} from './ResourceRows';

/** Resources from game select (Resources.dc.html:62-95): every game's share of this period, then one game's tasks. */
export function ResourceGames({ wide }: { wide: boolean }) {
  const resources = useResourceContexts();
  const [picked, setPicked] = useState<string>();
  const col = wide ? 'rs-col rows pane' : 'rs-col rows';
  if (resources.isPending) return <div className="sub">Loading…</div>;
  if (resources.isError) return <ResourcesError error={resources.error} />;
  const { games } = resources.data;
  const looks = rowLooks(games);
  if (games.length === 0) return <div className="sub">No games yet</div>;
  // On a phone the list and one game take turns; wide screens show both, with the first game open.
  const selected = games.find(({ id }) => id === picked) ?? (wide ? games[0] : undefined);
  return (
    <>
      {(wide || !selected) && (
        <div className={col}>
          <div className="cap" style={{ padding: '0 6px' }}>
            This period by game
          </div>
          {games.map((game, index) => (
            <GameRow
              key={game.id}
              game={game}
              look={looks[index]}
              on={wide && game.id === selected?.id}
              onPick={() => setPicked(game.id)}
            />
          ))}
        </div>
      )}
      {selected && (
        <div className={col} role="region" aria-label={selected.title} key={selected.id}>
          <DrillHeading
            title={selected.title}
            backLabel="All games"
            onBack={wide ? undefined : () => setPicked(undefined)}
          >
            <ResourceValues share={selected} stacked={false} />
          </DrillHeading>
          <TaskSections active={selected.active} previous={selected.previous} />
        </div>
      )}
    </>
  );
}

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

function GameRow({
  game,
  look,
  on,
  onPick,
}: {
  game: ResourceGame;
  look?: PlaceholderLook;
  on: boolean;
  onPick: () => void;
}) {
  const shipped = game.previous.filter((task) => !task.stopped).length;
  return (
    <GlassBoardButton className={on ? 'row wk pic game on' : 'row wk pic game'} onClick={onPick}>
      {game.imageUrl ? (
        <img className="wk-img" {...apiMediaProps(game.imageUrl)} alt="" />
      ) : (
        <Placeholder look={look} />
      )}
      <div className="grow wk-t">
        <div className="t">{game.title}</div>
        <div className="s">{`${game.active.length} working · ${shipped} shipped`}</div>
        {/* The bar is the game's share of this period's recorded use. */}
        <div className="rs-share">
          <b style={{ width: `${Math.round(game.mineralsPercent ?? 0)}%` }} />
        </div>
      </div>
      <ResourceValues share={game} />
    </GlassBoardButton>
  );
}
