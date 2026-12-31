import { useLocation } from 'react-router';

import { gameRootMode } from '../../app/screen';
import { LoadingLine } from '../../components/LoadingLine';
import { useLoadingMenu } from './use-loading-menu';
import './game.css';
import './game-loading.css';

export { LoadingLine };

/** The game screen while nobody has said yet whether this person may open its editor. */
export function GameLoading() {
  return (
    <section className="game-screen" aria-label="Play and edit">
      <LoadingLine />
    </section>
  );
}

/**
 * The wait for the account and for the game screen's script. Play keeps the empty screen that its loading art starts
 * from, and its Menu button and Escape are the pause menu's already: the game screen opens it when it is there.
 */
export function GameAccountLoading() {
  const { pathname, search } = useLocation();
  const play = gameRootMode(pathname, search) === 'play';
  const menu = useLoadingMenu({ hosts: play, running: false });
  return play && !menu.shown ? null : <GameLoading />;
}
