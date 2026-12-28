import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { GameDetail } from './GameDetail';
import type { GameSummary } from './types';

vi.mock('./RequestButton', () => ({ RequestButton: () => null }));

const game: GameSummary = {
  id: 'g-blobs',
  slug: 'blobs',
  ownerId: 'o',
  repo: null,
  title: 'Blobs',
  createdAt: '',
  creatorName: 'Uncle Kevin',
  stats: { version: '33.43.1' },
};

describe('game detail', () => {
  // Kevin 2026-12-23 on the opened game: "delete player, move version number to tag on right".
  it('shows no creator line and the version as a tag in the title row', () => {
    const { container } = render(<GameDetail game={game} onPlay={vi.fn()} onEdit={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByText('Uncle Kevin')).toBeNull();
    const version = screen.getByText('v33.43.1');
    expect(version.closest('.games-title-row')).not.toBeNull();
    expect(version).toHaveClass('games-version-pill');
    expect(container.querySelector('.games-detail-meta')).toBeNull();
  });
});
