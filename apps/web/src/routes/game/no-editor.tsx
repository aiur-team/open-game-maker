import { NO_BUILD_ID } from '../../features/editor/api';
import type { GameMetadata } from '../../features/editor/api';
import type { GameSummary } from '../games/types';
import { LoadingLayer } from './LoadingLayer';

/**
 * A game still being created, or one whose creation failed, has no repository to build an editor from, so its editor
 * view shows a coming-soon state (Kevin, 2026-12-20) while it has no build. So does a created game with nothing to edit yet (no build, preview,
 * stage or scenery; GameScreen decides that); one with scenery keeps its scene editor.
 */
export function gameUncreated(game: (GameMetadata & Pick<GameSummary, 'creationStatus'>) | undefined): boolean {
  return game?.creationStatus === 'creating' || game?.creationStatus === 'failed';
}

/** The coming-soon page re-reads a game being created, or whose creation failed and may be retried, until it can open. */
export function untilCreated(
  comingSoon: boolean,
  game: (GameMetadata & Pick<GameSummary, 'creationStatus'>) | undefined,
): number | false {
  return comingSoon && gameUncreated(game) ? 10_000 : false;
}

/** The coming-soon page checks for its game's first build, so the editor opens by itself once the build lands. */
export function untilFirstBuild(comingSoon: boolean, buildId: string | undefined): number | false {
  return comingSoon && buildId === NO_BUILD_ID ? 10_000 : false;
}

/**
 * Kevin 2026-12-20 (#3499): the coming-soon page shows the logo over the game's blurred thumbnail. A game still being
 * created has its wizard logo before any thumbnail, so the logo itself becomes the blurred backdrop.
 */
export function withLogoBackdrop<T extends Parameters<typeof LoadingLayer>[0]['game']>(game: T): T {
  if (game.coverUrl || game.coverImage || !game.logoUrl || game.logoInArt) return game;
  return { ...game, coverUrl: game.logoUrl, coverImage: game.logoImage };
}

/** The editor view's stage for a game with no editor yet: its art and logo in the app's coming-soon look. */
export function NoEditorStage({ game, gameId }: { game: Parameters<typeof LoadingLayer>[0]['game']; gameId: string }) {
  return (
    <div className="game-stage-area" data-edit-frame="">
      <div className="game-stage">
        <LoadingLayer comingSoon game={withLogoBackdrop(game)} gameId={gameId} />
      </div>
    </div>
  );
}
