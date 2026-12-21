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

/** `creationLook` is the look picked in New Game; the API sends it while the game has no repository. */
type StageGame = Parameters<typeof LoadingLayer>[0]['game'] & { creationLook?: string } & Pick<
    GameSummary,
    'creationStatus'
  >;

/**
 * Kevin 2026-12-20 (#3499): the coming-soon page shows the logo over the game's blurred thumbnail. A game still being
 * created has no art of its own yet, so its thumbnail is the still of the look picked in New Game, the one the wizard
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

/** The editor view's stage for a game with no editor yet: its art and logo in the app's coming-soon look. */
export function NoEditorStage({ game, gameId }: { game: StageGame; gameId: string }) {
  return (
    <div className="game-stage-area" data-edit-frame="">
      <div className="game-stage">
        {needsLookBackdrop(game) ? <LookLayer game={game} gameId={gameId} /> : <Layer game={game} gameId={gameId} />}
      </div>
    </div>
  );
}

function LookLayer({ game, gameId }: { game: StageGame; gameId: string }) {
  const catalog = useCatalog();
  return <Layer game={withLookBackdrop(game, catalog.data)} gameId={gameId} />;
}

function Layer({ game, gameId }: { game: StageGame; gameId: string }) {
  return <LoadingLayer comingSoon forging={game.creationStatus === 'creating'} game={game} gameId={gameId} />;
}
