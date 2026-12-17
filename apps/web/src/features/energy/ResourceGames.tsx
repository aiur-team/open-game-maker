import { useState } from 'react';
import type { ResourceGame } from '@ogm/contracts/browser';
import { GlassWorkCard } from '../../components/glass';
import { useResourceContexts } from './api';
import { DrillHeading, ResourcesError, ResourceValues, TaskSections } from './ResourceRows';

/** Resources from game select (#3050): every game's share of this period, then one game's tasks. */
export function ResourceGames({ wide }: { wide: boolean }) {
  const resources = useResourceContexts();
  const [picked, setPicked] = useState<string>();
  if (resources.isPending) return <p className="resources-empty">Loading…</p>;
  if (resources.isError) return <ResourcesError error={resources.error} />;
  const { games } = resources.data;
  if (games.length === 0) return <p className="resources-empty">No games yet</p>;
  // On a phone the list and one game take turns; wide screens show both, with the first game open.
  const selected = games.find(({ id }) => id === picked) ?? (wide ? games[0] : undefined);
  const largest = Math.max(...games.map(({ mineralsPercent }) => mineralsPercent ?? 0));
  return (
    <div className="resources-main">
      {(wide || !selected) && (
        <div className="resources-col">
          <h2 className="resources-cap">This period by game</h2>
          {games.map((game) => (
            <GlassWorkCard
              key={game.id}
              variant="game"
              title={game.title}
              detail={`${game.active.length} working · ${game.previous.length} shipped`}
              image={game.imageUrl}
              fallbackKey={game.id}
              progress={largest > 0 ? ((game.mineralsPercent ?? 0) / largest) * 100 : null}
              selected={wide && game.id === selected?.id}
              metrics={<ResourceValues share={game} />}
              onSelect={() => setPicked(game.id)}
            />
          ))}
        </div>
      )}
      {selected && (
        <GameWork key={selected.id} game={selected} onBack={wide ? undefined : () => setPicked(undefined)} />
      )}
    </div>
  );
}

function GameWork({ game, onBack }: { game: ResourceGame; onBack?: () => void }) {
  return (
    <div className="resources-col" aria-label={game.title} role="region">
      <DrillHeading title={game.title} backLabel="All games" onBack={onBack}>
        <ResourceValues share={game} />
      </DrillHeading>
      <TaskSections active={game.active} previous={game.previous} />
    </div>
  );
}
