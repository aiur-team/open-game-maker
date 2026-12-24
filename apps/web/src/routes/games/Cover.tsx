import type { GameSummary } from './types';
import { DisplayImage } from './DisplayImage';
import { ShowcaseCover } from './ShowcaseCover';

type CoverGame = Pick<
  GameSummary,
  'title' | 'logoInArt' | 'coverUrl' | 'coverImage' | 'logoUrl' | 'logoStatus' | 'showcase' | 'slotImages'
>;

export function hasCoverTitle(game: CoverGame): boolean {
  return !game.logoInArt && !game.logoUrl && !game.logoStatus;
}

export function Cover({
  game,
  hero = false,
  eager = false,
}: {
  game: CoverGame;
  hero?: boolean;
  eager?: boolean | 'low';
}) {
  if (game.coverUrl) {
    return (
      <DisplayImage
        className="game-cover-image"
        src={game.coverUrl}
        image={game.coverImage}
        variants={game.slotImages?.tile}
        sizes={
          hero
            ? '(max-width: 600px) 85vw, (max-width: 1000px) 50vw, 640px'
            : '(max-width: 600px) 45vw, (max-width: 1000px) 25vw, 240px'
        }
        priority={hero || eager}
        placeholder
        keepShown
        parallaxArt
      />
    );
  }

  if (game.showcase)
    return <ShowcaseCover id={game.showcase.id} title={hasCoverTitle(game) ? game.title : ''} hero={hero} />;

  return (
    <div className="game-cover-placeholder" aria-hidden="true">
      {hasCoverTitle(game) && <span>{game.title}</span>}
    </div>
  );
}
