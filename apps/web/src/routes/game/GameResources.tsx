import { useLocation, useOutletContext, useParams } from 'react-router';

import { ResourcesScreen } from '../../features/energy/ResourcesScreen';

/** `/g/:gameId/resources`: Resources for the game being edited. The editor stays mounted behind it, as it was left. */
export function GameResources() {
  const { gameId = '' } = useParams();
  const { search } = useLocation();
  const { title } = useOutletContext<{ title?: string }>();
  return (
    <ResourcesScreen context="editor" game={{ id: gameId, title }} back={`/g/${encodeURIComponent(gameId)}${search}`} />
  );
}
