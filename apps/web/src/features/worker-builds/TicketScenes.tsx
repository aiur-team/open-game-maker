import { useQuery } from '@tanstack/react-query';

import { Icon } from '../../components/Icon';
import { getEditorScenes } from '../editor/api';
import { sceneEditorPath, sceneTitle } from '../editor/scenes/scene-source';
import './ticket-scenes.css';

/**
 * The scenes a ticket's agent pushed (#1212), each opening the map maker on that scene; the link names the latest
 * revision the agent wrote, and the editor opens the head, which holds it. A push lands in the shared scene store at
 * once, so a read every 30 s shows it within a minute.
 */
export function TicketScenes({ gameId, ticket }: { gameId: string; ticket: string }) {
  const scenes = useQuery({
    queryKey: ['editor-scenes', gameId],
    queryFn: () => getEditorScenes(gameId),
    refetchInterval: 30_000,
    retry: false,
  });
  const pushed = (scenes.data?.scenes ?? []).filter((scene) => scene.agents?.[ticket] !== undefined);
  if (pushed.length === 0) return null;
  return (
    <nav className="ticket-scenes" aria-label="Scenes">
      {pushed.map((scene) => {
        const title = scene.name ?? sceneTitle(scene.id);
        return (
          <a key={scene.id} href={sceneEditorPath(gameId, scene.id, scene.agents[ticket])} aria-label={`Edit ${title}`}>
            <Icon name="map" />
            <span>{title}</span>
          </a>
        );
      })}
    </nav>
  );
}
