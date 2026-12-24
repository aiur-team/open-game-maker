import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ICONS } from '../../icons';
import { GameCell } from './GameCell';
import { mergeShowcase } from './showcase';
import records from './showcase-data.json';
import { Tile } from './Tile';

afterEach(cleanup);

it.each([
  [undefined, 'New', 'New'],
  [4.2, '★ 4.2', 'Rating 4.2'],
])('uses the real tile data when a showcase slug matches and the server rating is %s', (rating, label, description) => {
  const game = {
    id: 'g-goblin',
    slug: 'goblin-cellar',
    ownerId: 'o',
    repo: null,
    title: 'Goblin Cellar',
    createdAt: '',
    publishedReleaseId: 'release',
    tagline: 'A published dungeon adventure',
    stats: { rating, plays: 42, version: '2.0' },
  };
  const [listedGame] = mergeShowcase([game]);
  const { container } = render(
    <Tile game={listedGame!} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />,
  );

  expect(container.querySelector('.game-new-badge')).toHaveTextContent(label);
  const tile = screen.getByRole('button', { name: `${game.title}: ${game.tagline}` });
  expect(tile).toBeVisible();
  expect(tile).toHaveAccessibleDescription(description);
  expect(listedGame).toBe(game);
});

it.each([false, true])('shows one centered fallback title with demo badge %s', (demo) => {
  const game = {
    id: 'g',
    ownerId: 'o',
    repo: null,
    title: 'The House of Loki',
    createdAt: '',
    publishedReleaseId: 'release',
    demo,
  };
  const { container } = render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);
  expect(screen.getAllByText('The House of Loki')).toHaveLength(1);
  expect(container.querySelector('.game-cover-placeholder')).toHaveTextContent('The House of Loki');
  expect(container.querySelector('.game-tile-meta strong')).toBeNull();
});
// Imported games live in the ordinary library (#3403); the card alone says where the game came from.
it.each([false, true])('tags an imported game on its card only when imported is %s', (imported) => {
  const game = { id: 'g', ownerId: 'o', repo: null, title: 'The House of Loki', createdAt: '', imported };
  const { container } = render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);
  expect(container.querySelector('.game-imported-pill')?.textContent ?? null).toBe(imported ? 'Imported' : null);
  expect(
    screen.getByRole('button', { name: imported ? 'The House of Loki, Imported' : 'The House of Loki' }),
  ).toBeVisible();
});

const curatedFixtures = () =>
  mergeShowcase(
    records.map((record) => ({
      id: `showcase:${record.id}`,
      slug: record.id,
      title: record.title,
      ownerId: 'o',
      repo: null,
      createdAt: '',
    })),
  );

it('marks a restricted coming soon game for its viewer', () => {
  const game = {
    id: 'g',
    ownerId: 'o',
    repo: null,
    title: 'Soon',
    createdAt: '',
    releaseState: 'coming_soon' as const,
    canPlay: false,
    stats: { rating: 4.2 },
  };
  const { rerender } = render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);
  expect(screen.getByText('Coming soon')).toBeVisible();
  const tile = screen.getByRole('button', { name: 'Soon: Coming soon' });
  expect(tile).toBeInTheDocument();
  expect(tile).not.toHaveAccessibleDescription();
  // Kevin 2026-12-13: a coming-soon game's art shows desaturated so it reads as not yet playable.
  expect(tile.querySelector('.game-cover')).toHaveAttribute('data-coming-soon');
  rerender(
    <Tile
      game={{ ...game, releaseState: 'released' }}
      selected={false}
      tabIndex={0}
      onClick={vi.fn()}
      onFocus={vi.fn()}
    />,
  );
  expect(screen.getByRole('button').querySelector('.game-cover')).not.toHaveAttribute('data-coming-soon');
  rerender(
    <Tile game={{ ...game, canPlay: true }} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />,
  );
  expect(screen.getByText('Coming soon')).toBeVisible();
});

it('announces the delisted state without the rating it replaces', () => {
  const game = {
    id: 'g',
    ownerId: 'o',
    repo: null,
    title: 'Old game',
    createdAt: '',
    delistedAt: '2026-12-11T00:00:00Z',
    stats: { rating: 4.2 },
  };
  render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Old game: Delisted' })).not.toHaveAccessibleDescription();
});

describe('showcase tile', () => {
  it('replaces the title with a declared logo while retaining the accessible name', () => {
    const game = { ...curatedFixtures()[0]!, logoUrl: '/logo.png' };
    const { container } = render(
      <Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: new RegExp(game.title) })).toBeInTheDocument();
    expect(container.querySelector('img[src="/logo.png"]')).toBeInTheDocument();
    expect(screen.queryByText(game.title)).not.toBeInTheDocument();
  });

  it('shows the featured badge, title, icons and rating from the prototype', () => {
    const entry = curatedFixtures().find((game) => game.title === 'Mossy Leap')!;
    const game = { ...entry, showcase: { ...entry.showcase!, badge: 'Featured' } };
    render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);
    expect(screen.getByText('Featured')).toBeVisible();
    expect(screen.getAllByText('Mossy Leap').length).toBeGreaterThan(0);
    expect(screen.getByText('★ 4.5')).toBeVisible();
    expect(screen.getByLabelText('Platformer, Cute, Retro')).toBeInTheDocument();
  });

  it('draws the shared pencil for both showcase tag keys without changing their labels', () => {
    const entry = curatedFixtures()[0]!;
    const game = {
      ...entry,
      showcase: {
        ...entry.showcase!,
        displayTags: [
          { key: 'sketch', label: 'Sketch', kind: 'vibe', color: 'var(--orange-b)' },
          { key: 'pencil', label: 'Pencil', kind: 'vibe', color: 'var(--purple-b)' },
        ],
      },
    };
    render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);

    const pencil = new DOMParser().parseFromString(ICONS.edit!, 'text/html').querySelector('svg')!.outerHTML;
    const icons = screen.getByLabelText('Sketch, Pencil').querySelectorAll('svg');
    expect([...icons].map((icon) => icon.outerHTML)).toEqual([pencil, pencil]);
  });
});

it('does not repeat the text title in the placeholder behind a logo', () => {
  const game = {
    id: 'g',
    ownerId: 'o',
    repo: null,
    title: 'Blobs',
    createdAt: '',
    logoUrl: '/logo.png',
  };
  render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);
  expect(screen.queryByText('Blobs')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Blobs' })).toBeInTheDocument();
});

it('uses the genre icons on a real game tile rather than player tags', () => {
  const game = {
    id: 'g',
    ownerId: 'o',
    repo: null,
    title: 'Blobs',
    slug: 'blobs',
    createdAt: '',
    tags: ['Solo', 'Multiplayer', 'Cozy'],
    choices: { genre: ['puzzle'] },
  };
  render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);
  expect(screen.getByLabelText('puzzle, Cozy')).toBeInTheDocument();
  expect(screen.queryByLabelText('Solo, Multiplayer')).toBeNull();
  cleanup();
  const unknown = { id: 'g', ownerId: 'o', repo: null, title: 'Game', createdAt: '', tags: ['Zany'] };
  const { container } = render(
    <Tile game={unknown} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />,
  );
  expect(screen.getByLabelText('Zany')).toBeInTheDocument();
  expect(container.querySelector('.game-tag-icons svg')).not.toBeNull();
});

it('shows creating status and prevents opening a game before repository provisioning finishes', () => {
  const game = {
    id: 'g-creating',
    ownerId: 'o',
    repo: null,
    title: 'Castle Game',
    createdAt: '',
    creationStatus: 'creating' as const,
  };
  const onClick = vi.fn();
  render(<Tile game={game} selected={false} tabIndex={0} onClick={onClick} onFocus={vi.fn()} />);
  expect(screen.getByText('Creating…')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Castle Game: Creating' })).toBeDisabled();
});

it('shows retained uncertain creates as failed setup instead of a dead game tile', () => {
  const game = {
    id: 'g-uncertain',
    ownerId: 'o',
    repo: null,
    title: 'Castle Game',
    createdAt: '',
    creationStatus: 'failed' as const,
  };
  render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);
  expect(screen.getByText('Setup failed')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Castle Game: Setup failed' })).toBeDisabled();
});

it('lets the owner tap a failed setup to continue creating it (#3515)', async () => {
  const game = {
    id: 'g-failed',
    ownerId: 'o',
    repo: null,
    title: 'Castle Game',
    createdAt: '',
    creationStatus: 'failed' as const,
  };
  const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise<Response>(() => undefined));
  vi.stubGlobal('fetch', fetch);
  const onClick = vi.fn();
  render(<Tile game={game} owned selected={false} tabIndex={0} onClick={onClick} onFocus={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Castle Game: Setup failed' }));
  expect(onClick).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/games/g-failed/resume');
  expect(await screen.findByText('Creating…')).toBeVisible();
  vi.unstubAllGlobals();
});

// #1312: a refreshed list pointed a card at a new build's logo and the card blanked until it loaded.
it('keeps a card logo on screen while a refreshed list changes it, and loads first-screen art first', () => {
  const game = { id: 'g', ownerId: 'o', repo: null, title: 'Dusk Helm', createdAt: '' };
  const props = { selected: false, tabIndex: 0, onClick: vi.fn(), onFocus: vi.fn() };
  const { container, rerender } = render(<Tile game={{ ...game, logoUrl: '/old.png' }} eager {...props} />);
  const old = container.querySelector<HTMLImageElement>('img.game-logo')!;
  expect(old).toHaveAttribute('fetchpriority', 'high');
  expect(old).toHaveAttribute('loading', 'eager');
  Object.defineProperty(old, 'naturalWidth', { configurable: true, value: 300 });
  fireEvent.load(old);

  rerender(<Tile game={{ ...game, logoUrl: '/new.png' }} eager {...props} />);
  const logos = [...container.querySelectorAll('img.game-logo')];
  expect(logos.map((img) => img.getAttribute('src'))).toEqual(['/new.png', '/old.png']);
  expect(logos[1]).toBe(old);

  rerender(<Tile game={{ ...game, logoUrl: '/new.png' }} {...props} />);
  expect(container.querySelector('img.game-logo')).toHaveAttribute('loading', 'lazy');
});

it('shows a Demo pill only for flagged games, including showcase tiles', () => {
  const game = { id: 'g', ownerId: 'o', repo: null, title: 'Game', createdAt: '' };
  const props = { selected: false, tabIndex: 0, onClick: vi.fn(), onFocus: vi.fn() };
  const { rerender } = render(<Tile game={game} {...props} />);
  expect(screen.queryByText('Demo')).toBeNull();
  rerender(<Tile game={{ ...game, demo: true }} {...props} />);
  expect(screen.getByText('Demo')).toBeVisible();
  expect(screen.getByText('Demo')).toHaveClass('ogm-glass-tag');
  expect(screen.getByRole('button', { name: 'Game, Demo' })).toBeInTheDocument();
  rerender(<Tile game={{ ...curatedFixtures()[0]!, demo: true }} {...props} />);
  expect(screen.getByText('Demo')).toBeVisible();
});

it('keeps an embedded title accessible without drawing another title or logo', () => {
  const game = {
    id: 'g',
    ownerId: 'o',
    repo: null,
    title: 'Loki',
    createdAt: '',
    coverUrl: '/cover.png',
    logoUrl: '/logo.png',
    logoInArt: true,
  };
  const { container } = render(<Tile game={game} selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Loki' })).toBeInTheDocument();
  expect(screen.queryByText('Loki')).toBeNull();
  expect(container.querySelector('.game-logo')).toBeNull();
});

it('keeps a new game accessible while its logo is pending or unavailable', () => {
  const game = { id: 'g', ownerId: 'o', repo: null, title: 'Lantern Bay', createdAt: '' };
  const props = { selected: false, tabIndex: 0, onClick: vi.fn(), onFocus: vi.fn() };
  const { container, rerender } = render(<Tile game={{ ...game, logoStatus: 'pending' }} {...props} />);
  expect(screen.getByRole('button', { name: 'Lantern Bay' })).toBeInTheDocument();
  expect(screen.queryByText('Lantern Bay')).toBeNull();

  rerender(<Tile game={{ ...game, coverUrl: '/cover.png', logoStatus: 'failed' }} {...props} />);
  expect(screen.queryByText('Lantern Bay')).toBeNull();

  rerender(<Tile game={{ ...game, coverUrl: '/cover.png', logoUrl: '/selected.png' }} {...props} />);
  expect(container.querySelector('img.game-logo')).toHaveAttribute('src', '/selected.png');
  expect(screen.queryByText('Lantern Bay')).toBeNull();
});

it('falls back to the game title when a card logo or cover picture cannot load', () => {
  const props = { selected: false, tabIndex: 0, onClick: vi.fn(), onFocus: vi.fn() };
  const base = { id: 'g', ownerId: 'o', repo: null, title: 'Dusk Helm', createdAt: '' };
  const { container, rerender } = render(
    <Tile game={{ ...base, coverUrl: '/cover.png', logoUrl: '/missing-logo.png' }} {...props} />,
  );
  expect(screen.queryByText('Dusk Helm')).toBeNull();
  fireEvent.error(container.querySelector('img.game-logo')!);
  expect(container.querySelector('img.game-logo')).toBeNull();
  expect(screen.getAllByText('Dusk Helm')).toHaveLength(1);

  fireEvent.error(container.querySelector('img.game-cover-image')!);
  expect(container.querySelector('img.game-cover-image')).toBeNull();
  expect(container.querySelector('.game-cover-placeholder')).toHaveTextContent('Dusk Helm');
  expect(screen.getAllByText('Dusk Helm')).toHaveLength(1);

  rerender(<Tile game={{ ...base, coverUrl: '/missing-art.png', logoInArt: true }} {...props} />);
  expect(screen.queryByText('Dusk Helm')).toBeNull();
  fireEvent.error(container.querySelector('img.game-cover-image')!);
  expect(container.querySelector('img.game-cover-image')).toBeNull();
  expect(screen.getAllByText('Dusk Helm')).toHaveLength(1);
});

it('shows the title once inside a shared-cover cell when both pictures fail to load', () => {
  const game = {
    id: 'g-cell',
    ownerId: 'o',
    repo: null,
    title: 'Cloud Spire',
    createdAt: '',
    coverUrl: '/missing-cover.png',
    logoUrl: '/missing-logo.png',
  };
  const { container } = render(
    <GameCell
      game={game}
      selected={false}
      tile={<Tile game={game} sharedCover selected={false} tabIndex={0} onClick={vi.fn()} onFocus={vi.fn()} />}
      spotlight={null}
    />,
  );
  fireEvent.error(container.querySelector('img.game-cover-image')!);
  fireEvent.error(container.querySelector('img.game-logo')!);
  expect(container.querySelector('img')).toBeNull();
  expect(screen.getAllByText('Cloud Spire')).toHaveLength(1);
});
