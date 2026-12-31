import { Navigate } from 'react-router';
import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';
import { useCapability } from '../../lib/api/capability';

const ExternalGameScreen = lazyScreen(() => import('./ExternalGameScreen'), 'ExternalGameScreen');

/** The source belongs to makers, so anyone else goes to the games, as from their other pages (#3968). */
function SourceRoute() {
  const account = useCapability();
  if (account.isPending) return null;
  if (account.data && account.data.capability !== 'creator') return <Navigate replace to="/all" />;
  return <ExternalGameScreen />;
}

export const route: ScreenRoute = {
  path: '/all/game/:gameId/source',
  element: <SourceRoute />,
  chrome: 'bare',
  auth: 'required',
};
