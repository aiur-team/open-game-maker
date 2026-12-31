import { lazyScreen } from '../../app/lazy-screen';
import { GameAccountLoading } from './GameLoading';

/** The game with its editor. The list of games fetches it ahead, so that Play stays quick (`warmTrailers.ts`). */
export const GameScreen = lazyScreen(() => import('./GameScreen'), 'GameScreen', <GameAccountLoading />);
