import { Navigate, Outlet, useLocation, useMatch, useParams } from 'react-router';

import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';
import { GameLoading } from '../game/GameLoading';
import { PlayLinkMessage } from '../play/PlayScreen';
import { playLinkDenial, playTarget, useBuildLink, usePlayLink } from '../play/api';

const ShortReviewScreen = lazyScreen(() => import('../review/ReviewScreen'), 'ShortReviewScreen');

// A game's short links on its hosted instance (#591): `/<slug>` opens the game's page in the library, `/<slug>/play`
// plays it, `/<slug>/edit` opens its editor (`gm scene push` links `/<slug>/edit?scene=<scene>&rev=<n>`, #1212) and
// `/<slug>/build/<code>` opens one build and `/<slug>/review/<n>` opens one of its reviews (`/<slug>/review` lists them all). App screens never lose their address to a slug: the
// router ranks a screen's own path above `/:slug`, and the API never hands a game a reserved slug.
function GameLink({ to }: { to: 'page' | 'play' | 'edit' }) {
  const { slug = '' } = useParams();
  const location = useLocation();
  const link = usePlayLink(slug);

  if (link.isError) return <PlayLinkMessage denial={playLinkDenial(link.error)} />;
  if (!link.data) return <GameLinkLoading />;
  const game = link.data;
  if (to === 'play') return <Navigate replace to={playTarget(game.id, game, location.search)} />;
  if (to === 'edit') {
    const params = new URLSearchParams(location.search);
    params.set('mode', 'edit');
    return <Navigate replace to={`/g/${encodeURIComponent(game.id)}?${params.toString()}`} />;
  }
  return <Navigate replace to={`/all?spotlight=${encodeURIComponent(game.id)}`} />;
}

/** `/<slug>/build/<code>` opens that one build, as `?build=` does, with everything else the link asks for. */
function BuildLink() {
  const { slug = '', code = '' } = useParams();
  const { search } = useLocation();
  const link = useBuildLink(slug, code);

  if (link.isError) return <PlayLinkMessage denial={playLinkDenial(link.error)} />;
  if (!link.data) return null;
  const { gameId, buildId } = link.data;
  const rest = new URLSearchParams(search);
  rest.delete('build');
  const query = new URLSearchParams([['build', buildId], ...rest]);
  return <Navigate replace to={`/g/${encodeURIComponent(gameId)}?${query}`} />;
}

/** `/<slug>/edit` waits as the editor does. The other links wait on the screen they came from. */
function GameLinkLoading() {
  return useMatch('/:slug/edit') ? <GameLoading /> : null;
}

export const route: ScreenRoute = {
  path: '/:slug',
  element: <Outlet />,
  loading: <GameLinkLoading />,
  chrome: 'app',
  auth: 'required',
  children: [
    { path: '', element: <GameLink to="page" /> },
    { path: 'play', element: <GameLink to="play" /> },
    { path: 'build/:code', element: <BuildLink /> },
    { path: 'edit', element: <GameLink to="edit" /> },
    { path: 'review', element: <ShortReviewScreen /> },
    { path: 'review/:number', element: <ShortReviewScreen /> },
  ],
};
