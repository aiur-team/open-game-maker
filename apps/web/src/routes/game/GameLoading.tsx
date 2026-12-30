import { useLocation } from 'react-router';

import { gameRootMode } from '../../app/screen';
import { LoadingLine } from '../../components/LoadingLine';
import './game.css';
import './game-loading.css';

/** The game screen while nobody has said yet whether this person may open its editor. */
export function GameLoading() {
  return (
    <section className="game-screen" aria-label="Play and edit">
      <LoadingLine />
    </section>
  );
}

/** The account check on a game's own address. Play keeps the empty screen that its loading art starts from. */
export function GameAccountLoading() {
  const { pathname, search } = useLocation();
  return gameRootMode(pathname, search) === 'play' ? null : <GameLoading />;
}
