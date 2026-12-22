import { Link } from 'react-router';

import type { ScreenRoute } from '../../app/screen';
import '../games/games.css';

/** Every address no other screen claims, in the look of a play link that points nowhere (PlayScreen.tsx). */
function NotFoundScreen() {
  return (
    <div className="games-screen">
      <p className="games-status" role="status">
        This page doesn’t exist. <Link to="/all">Your games</Link>
      </p>
    </div>
  );
}

export const route: ScreenRoute = { path: '/*', element: <NotFoundScreen />, chrome: 'app', auth: 'none' };
