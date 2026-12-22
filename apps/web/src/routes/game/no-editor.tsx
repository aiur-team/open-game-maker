import { NO_BUILD_ID } from '../../features/editor/api';
import type { GameMetadata } from '../../features/editor/api';
import type { GameSummary } from '../games/types';
import {
  adjustStyleChoices,
  lookThumbnail,
  styleChoices,
  useCatalog,
  type CatalogFamily,
  type StyleChoice,
} from '../new/catalog';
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

/** `creationLook` is the look picked in New Game. */
type StageGame = Parameters<typeof LoadingLayer>[0]['game'] & { creationLook?: string } & Pick<
    GameSummary,
    'creationStatus'
  >;

/**
 * Kevin 2026-12-20 (#3499): the coming-soon page shows the logo over the game's blurred thumbnail. A game made in New
 * Game may have no art of its own yet, so its thumbnail is the still of the look picked there, the one the wizard
 * showed behind it. Without a known look it keeps the plain backdrop.
 */
export function withLookBackdrop<T extends StageGame>(game: T, families: CatalogFamily[] | undefined): T {
  if (!needsLookBackdrop(game) || !families) return game;
  const byId = (choices: StyleChoice[]) => choices.find(({ id }) => id === game.creationLook);
  const look = byId(styleChoices(families)) ?? byId(adjustStyleChoices(families));
  const url = look && lookThumbnail([look]);
  return url ? { ...game, coverUrl: url, coverImage: null } : game;
}

function needsLookBackdrop(game: StageGame): boolean {
  return !game.coverUrl && !game.coverImage && !game.logoInArt && Boolean(game.creationLook);
}

/** The game as its still shows it, wherever the game itself can't be shown: loading, not started, or no editor yet. */
export function useStillGame<T extends StageGame>(game: T): T {
  const catalog = useCatalog(needsLookBackdrop(game));
  return withLookBackdrop(game, catalog.data);
}

/** The editor view's stage for a game with no editor yet: its art and logo in the app's coming-soon look. */
export function NoEditorStage({ game, gameId }: { game: StageGame; gameId: string }) {
  return (
    <div className="game-stage-area" data-edit-frame="">
      <div className="game-stage">
        <LoadingLayer comingSoon forging={game.creationStatus === 'creating'} game={game} gameId={gameId} />
      </div>
    </div>
  );
}
