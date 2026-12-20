import { NO_BUILD_ID } from '../../features/editor/api';
import type { GameMetadata } from '../../features/editor/api';
import type { GameSummary } from '../games/types';
import { LoadingLayer } from './LoadingLayer';

/**
 * A game still being created, or one whose creation failed, has no repository to build an editor from, so its editor
 * view shows a coming-soon state (Kevin, 2026-12-20). A created game without a build keeps its scene editor: its owner
 * can already request terrain, lighting and placements there.
 */
export function gameUncreated(game: (GameMetadata & Pick<GameSummary, 'creationStatus'>) | undefined): boolean {
  return game?.creationStatus === 'creating' || game?.creationStatus === 'failed';
}

/** A game being created is checked again until its editor can open. */
export function whileCreating(game: (GameMetadata & Pick<GameSummary, 'creationStatus'>) | undefined): number | false {
  return game?.creationStatus === 'creating' ? 10_000 : false;
}

/** An editor waiting for its game's first build checks for it, so it opens by itself once the build lands. */
export function untilFirstBuild(mode: 'play' | 'edit', buildId: string | undefined): number | false {
  return mode === 'edit' && buildId === NO_BUILD_ID ? 10_000 : false;
}

/** The editor view's stage for a game with no editor yet: its art and logo in the app's coming-soon look. */
export function NoEditorStage({ game, gameId }: { game: Parameters<typeof LoadingLayer>[0]['game']; gameId: string }) {
  return (
    <div className="game-stage-area" data-edit-frame="">
      <div className="game-stage">
        <LoadingLayer comingSoon game={game} gameId={gameId} />
      </div>
    </div>
  );
}
