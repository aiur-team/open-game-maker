import type { ScreenRoute } from '../../app/screen';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { lazyScreen } from '../../app/lazy-screen';

const SliceScreen = lazyScreen(() => import('./SliceScreen'), 'SliceScreen');

// Retain the play tap before opening the same game shell for direct links and embedded cards.
function SliceEntry() {
  const { gameId = '' } = useParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const input = new URLSearchParams(search);
  const params = new URLSearchParams();
  for (const key of ['build', 'scenario', 'seed']) {
    const value = input.get(key);
    if (value !== null) params.set(key, value);
  }
  params.set('mode', 'play');
  params.set('slice', '1');
  // `start`: the tap on the review card that holds this page was the play tap.
  const started = input.has('start') && window.parent !== window;
  const destination = { pathname: `/g/${encodeURIComponent(gameId)}`, search: `?${params}` };
  if (started) return <Navigate to={destination} replace />;
  return <SliceScreen onPlay={() => navigate(destination, { replace: true })} />;
}

export const route: ScreenRoute = {
  path: '/g/:gameId/play',
  element: <SliceEntry />,
  chrome: 'bare',
  auth: 'required',
};
