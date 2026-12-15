import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Ambient } from './Ambient';
import { mergeShowcase } from './showcase';
import type { GameSummary } from './types';

const game: GameSummary = {
  id: 'game',
  ownerId: 'owner',
  title: 'Game',
  repo: null,
  createdAt: '',
};

describe('Ambient', () => {
  it('uses the trailer when no cover exists', () => {
    const { container } = render(<Ambient game={{ ...game, trailerUrl: '/trailer.mp4' }} />);
    expect(container.querySelector('video')).toHaveAttribute('src', '/trailer.mp4');
    expect(container.querySelector('video')?.muted).toBe(true);
    expect(container.querySelector('video')).toHaveAttribute('preload', 'metadata');
    expect(container.querySelector('video')).toHaveAttribute('crossorigin', 'anonymous');
  });

  it('prefers a trailer to showcase art when a game has no cover', () => {
    const [showcase] = mergeShowcase([{ ...game, id: 'showcase:goblin-cellar', trailerUrl: '/trailer.mp4' }]);
    const { container } = render(<Ambient game={showcase!} />);
    expect(container.querySelector('video')).toHaveAttribute('src', '/trailer.mp4');
  });
});
