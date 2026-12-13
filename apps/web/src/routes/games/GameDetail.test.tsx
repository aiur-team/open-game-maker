import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ICONS } from '../../icons';
import { initFocus } from '../../lib/input';
import { detailOf, gameAccent, GameDetail } from './GameDetail';
import { GameTrailer } from './GameTrailer';
import { mergeShowcase } from './showcase';
import records from './showcase-data.json';
import type { GameSummary } from './types';

vi.mock('../../features/commands-inbox/CommandsInbox', () => ({ CommandsInbox: () => null }));
vi.mock('../../features/game-menu/family/useActivity', () => ({ useActivity: () => ({ rows: [] }) }));

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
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

const blobs: GameSummary = {
  id: 'g-blobs',
  slug: 'blobs',
  ownerId: 'o',
  repo: null,
  title: 'Blobs',
  createdAt: '',
  logoUrl: '/blobs-logo.png',
  trailerUrl: '/blobs.mp4',
  tagline: 'Match colour blobs and drop blocks in a forest duel.',
  tags: ['Versus', 'Cozy'],
  choices: { genre: ['puzzle'] },
  stats: { plays: 31_400, version: '2.1.0' },
};
const goblin: GameSummary = {
  ...mergeShowcase([
    {
      ...blobs,
      id: 'g-goblin',
      slug: 'goblin-cellar',
      title: 'Goblin Cellar',
      tags: ['Dungeon'],
      choices: { genre: ['rpg'] },
      tagline: 'Build a dungeon full of goblins.',
      stats: { plays: 2_400, version: '2.0.0' },
    },
  ])[0]!,
  logoUrl: '/goblin-logo.png',
};

function detail(game: GameSummary, props: Partial<Parameters<typeof GameDetail>[0]> = {}) {
  return render(<GameDetail game={game} onPlay={vi.fn()} onEdit={vi.fn()} onClose={vi.fn()} {...props} />);
}

// Element tags and classes only; repeated siblings (one chip per tag, one cell per stat) collapse to one,
// so two games differ here only if the layout itself differs.
function shape(element: Element): string {
  const children = [...element.children].map(shape).filter((child, index, all) => child !== all[index - 1]);
  const name = `${element.tagName.toLowerCase()}${[...element.classList].map((name) => `.${name}`).join('')}`;
  return element.tagName === 'DL' || element.tagName === 'svg' ? name : `${name}(${children.join(',')})`;
}

describe('game detail', () => {
  it('shows the creator in the selected game detail', () => {
    detail({ ...blobs, creatorName: 'Uncle Kevin' });
    expect(screen.getByText('Uncle Kevin')).toBeVisible();
  });
  it('focuses the close control without scrolling the page', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    try {
      detail(blobs);
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    } finally {
      focus.mockRestore();
    }
  });
  // Kevin, 2026-11-29: Publish, Versions, Activity and Access leave the opened game for one settings cog.
  it('gives the owner one settings cog and a player only Play', () => {
    const view = detail({ ...blobs, canManageAccess: true, canEdit: true }, { canManage: true });
    for (const name of ['Publish', 'Versions', 'Activity', 'Access', 'Release', 'Coming Soon'])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(view.container.querySelector('.games-spotlight-actions')).toHaveAttribute('data-buttons', '3');
    // Core #2423: the detail's controls are the UI library's, one filled (tone) button per view.
    expect(screen.getByRole('button', { name: 'Play Blobs' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveClass('ogm-glass-button', 'ogm-tone-glassy');
    expect(screen.getByRole('button', { name: 'Blobs settings' })).toHaveClass('ogm-glass-orb');
    expect(screen.getByRole('button', { name: 'Close game' })).toHaveClass('ogm-glass-orb');
    for (const button of view.container.querySelectorAll('button'))
      expect(button.matches('.ogm-glass-button, .ogm-glass-orb, .ogm-glass-menu-item')).toBe(true);
    cleanup();
    const player = detail({ ...blobs, canManageAccess: false, canEdit: false }, { canManage: true });
    expect(screen.queryByRole('button', { name: 'Blobs settings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(player.container.querySelector('.games-spotlight-actions')).toHaveAttribute('data-buttons', '1');
  });
  it('does not offer play or edit to a restricted viewer', () => {
    detail({ ...blobs, releaseState: 'coming_soon', canPlay: false, canEdit: false });
    expect(screen.getByRole('button', { name: 'Play Blobs' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review scores' })).not.toBeInTheDocument();
  });
  it('offers the score review action without changing the play and edit controls', () => {
    const onReviewScores = vi.fn();
    detail(blobs, { onReviewScores });
    fireEvent.click(screen.getByRole('button', { name: 'Blobs settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review scores' }));
    expect(onReviewScores).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Play Blobs' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });
  it('reaches score review from game detail using controller directions and confirm', () => {
    initFocus();
    const onReviewScores = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <GameDetail
          game={{ ...blobs, canManageRelease: true }}
          canManage
          onPlay={vi.fn()}
          onClose={vi.fn()}
          onReviewScores={onReviewScores}
        />
      </QueryClientProvider>,
    );
    const press = (key: string) => {
      const target = document.activeElement as HTMLButtonElement;
      // The gamepad clicks the focused button when its synthetic Enter was not canceled.
      if (fireEvent.keyDown(target, { key }) && key === 'Enter') fireEvent.click(target);
    };

    expect(screen.getByRole('button', { name: 'Close game' })).toHaveFocus();
    press('ArrowDown');
    expect(screen.getByRole('button', { name: 'Play Blobs' })).toHaveFocus();
    press('ArrowRight');
    expect(screen.getByRole('button', { name: 'Blobs settings' })).toHaveFocus();
    press('Enter');
    expect(screen.getByRole('button', { name: 'Activity' })).toHaveFocus();
    press('ArrowRight');
    press('ArrowDown');
    press('ArrowRight');
    expect(screen.getByRole('button', { name: 'Review scores' })).toHaveFocus();
    press('Enter');
    expect(onReviewScores).toHaveBeenCalledOnce();
  });
  it('can dismiss with Escape as soon as the detail is committed', () => {
    const onClose = vi.fn();
    function PressEscape() {
      useLayoutEffect(() => {
        fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      }, []);
      return null;
    }
    render(
      <>
        <GameDetail game={blobs} onPlay={vi.fn()} onEdit={vi.fn()} onClose={onClose} />
        <PressEscape />
      </>,
    );
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('renders the same layout for every game, varying only the data', () => {
    const views = [];
    for (const game of [blobs, goblin]) {
      const { container, unmount } = detail(game);
      views.push({ shape: shape(container.firstElementChild!), html: container.innerHTML });
      unmount();
    }
    expect(views[0]!.shape).toBe(views[1]!.shape);
    expect(views[0]!.html).toContain('Match colour blobs');
    expect(views[1]!.html).toContain('Build a dungeon');
  });

  it('shows published details for a game with a matching showcase slug', () => {
    detail({
      ...goblin,
      tagline: 'Fresh description',
      tags: ['Puzzle'],
      choices: undefined,
      stats: { plays: 42, version: '9.0' },
    });
    expect(screen.getByText('Fresh description')).toBeVisible();
    expect(screen.getByText('Puzzle')).toBeVisible();
    expect(screen.queryByText('Dungeon')).toBeNull();
    expect(screen.getByText('v9.0')).toBeVisible();
    expect(screen.getByText('42 plays')).toBeVisible();
  });

  it('does not present showcase placeholder stats as a real game’s measured data', () => {
    const { container } = detail({ ...goblin, stats: undefined });
    expect(container.querySelector('.games-detail-meta')).toBeNull();
  });

  it('shows the name as text under an unobstructed trailer, never the logo', () => {
    const { container } = detail(blobs);
    expect(screen.getByRole('heading', { name: 'Blobs' })).toBeInTheDocument();
    expect(container.querySelector('img[src="/blobs-logo.png"]')).toBeNull();
    expect(container.querySelector('.game-logo')).toBeNull();
  });

  // Kevin, 2026-11-21: with no trailer yet, the expanded view shows the thumbnail with the logo on it, as the tile does.
  it('lays the logo over the cover when there is no trailer, shared cover or not', () => {
    const untrailered = { ...blobs, trailerUrl: undefined, coverUrl: '/cover.png' };
    for (const sharedCover of [false, true]) {
      const { container, unmount } = detail(untrailered, { sharedCover });
      expect(container.querySelector('video')).toBeNull();
      expect(
        container.querySelector('.games-spotlight-media .game-cover img.game-logo[src="/blobs-logo.png"]'),
      ).not.toBeNull();
      unmount();
    }
  });

  it('shows no logo for a game without one', () => {
    const { container } = detail({ ...blobs, trailerUrl: undefined, logoUrl: undefined, coverUrl: '/cover.png' });
    expect(container.querySelector('.game-logo')).toBeNull();
  });

  it('uses the painted-in logo without overlaying the separate logo in the spotlight', () => {
    const { container } = detail({ ...blobs, trailerUrl: undefined, coverUrl: '/painted-cover.png', logoInArt: true });
    expect(container.querySelector('.games-spotlight-media img[src="/painted-cover.png"]')).toBeInTheDocument();
    expect(container.querySelector('.games-spotlight-media .game-logo')).toBeNull();
  });

  it('shows a published game’s description, tags, stats and named icon actions', () => {
    detail(blobs);
    expect(screen.getByText('Match colour blobs and drop blocks in a forest duel.')).toBeVisible();
    const tags = screen.getByRole('list', { name: 'Tags' });
    expect([...tags.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['Puzzle', 'Versus', 'Cozy']);
    expect(tags.querySelectorAll('svg')).toHaveLength(3);
    expect(screen.getByText('v2.1.0')).toBeVisible();
    const plays = screen.getByText('31.4k plays');
    expect(plays).toBeVisible();
    expect(plays.closest('.games-title-row')).toContainElement(screen.getByRole('heading', { name: 'Blobs' }));
    expect(plays.querySelector('svg')).not.toBeNull();
    expect(plays).toHaveClass('ogm-glass-tag');
    const play = screen.getByRole('button', { name: 'Play Blobs' });
    const edit = screen.getByRole('button', { name: /^Edit$/ });
    for (const action of [play, edit]) {
      expect(action).toHaveTextContent(/^$/);
      expect(action.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
    const pencil = new DOMParser().parseFromString(ICONS.edit!, 'text/html').querySelector('svg');
    expect(edit.querySelector('svg')?.outerHTML).toBe(pencil?.outerHTML);
  });

  it('keeps distinct published tag labels when they share the pencil drawing', () => {
    detail({ ...blobs, tags: ['sketch', 'pencil'], choices: undefined });
    const tags = screen.getByRole('list', { name: 'Tags' });
    expect(tags).toHaveTextContent('Sketch');
    expect(tags).toHaveTextContent('Pencil');
    const pencil = new DOMParser().parseFromString(ICONS.edit!, 'text/html').querySelector('svg');
    expect([...tags.querySelectorAll('svg')].filter((icon) => icon.outerHTML === pencil?.outerHTML)).toHaveLength(2);
  });

  it('orders player tags first and uses the group icon for multiplayer', () => {
    const tags = detailOf({
      ...blobs,
      slug: 'other',
      tags: ['Puzzle', 'Multiplayer', 'Solo'],
      choices: undefined,
    }).tags;
    expect(tags.map(({ label }) => label)).toEqual(['Solo', 'Multiplayer', 'Puzzle']);
    expect(tags[1]?.key).toBe('party');
  });

  it('gives every tag on a card its own icon, genre before style (#1287)', () => {
    // Kevin on RestoreBound: four tags shared the generic sparkle. Each published game's list must stay distinct.
    const published: Pick<GameSummary, 'slug' | 'tags' | 'choices'>[] = [
      {
        slug: 'restorebound',
        tags: ['Pixel art', 'Turn-based', 'Story', 'Single player'],
        choices: { genre: ['RPG', 'Adventure'] },
      },
      { slug: 'dusk-helm', tags: undefined, choices: { genre: ['rpg', 'roguelike', 'adventure'] } },
      { slug: 'blobs', tags: ['Versus', 'Cozy', 'Solo', 'Multiplayer'], choices: undefined },
      {
        slug: 'odd',
        tags: ['Zany', 'Wacky', 'solo', 'Single-player', 'singleplayer', 'Narrative', 'Story'],
        choices: undefined,
      },
    ];
    for (const game of published) {
      const keys = detailOf({ ...blobs, ...game }).tags.map(({ key }) => key);
      expect(new Set(keys).size, `${game.slug}: ${keys.join(', ')}`).toBe(keys.length);
    }
    const restorebound = detailOf({ ...blobs, ...published[0] }).tags;
    expect(restorebound.map(({ label, key }) => `${label}:${key}`)).toEqual([
      'Single player:solo',
      'RPG:rpg',
      'Adventure:adventure',
      'Pixel art:pixel',
      'Turn-based:turns',
      'Story:story',
    ]);
  });

  it('keeps genre ahead of other play modes and style on curated cards', () => {
    // Little Fronts has nine curated tags; a phone row shows five, so its genre must not fall behind Versus/Online.
    const fronts = curatedFixtures().find(({ title }) => title === 'Little Fronts')!;
    const keys = detailOf(fronts).tags.map(({ key }) => key);
    expect(keys.slice(0, 5)).toEqual(['solo', 'strategy', 'battle', 'versus', 'online']);
    for (const card of curatedFixtures()) {
      const cardKeys = detailOf(card).tags.map(({ key }) => key);
      expect(new Set(cardKeys).size, `${card.title}: ${cardKeys.join(', ')}`).toBe(cardKeys.length);
    }
  });

  it('colours a tag with no curated colour from the shared palette tokens', () => {
    // Chrome colours live only in tokens.css, so an unknown tag must reuse a token, never a literal.
    const [tag] = detailOf({ ...blobs, slug: 'other', tags: ['Zany'], choices: undefined }).tags;
    expect(tag!.key).toBe('other');
    expect(tag!.color).toMatch(/^var\(--(?:red|orange|yellow|green|aqua|blue|purple)-b\)$/);
    expect(detailOf({ ...blobs, slug: 'other', tags: ['Zany'], choices: undefined }).tags[0]!.color).toBe(tag!.color);
  });

  it('hides only the rows a game has no data for', () => {
    const { container } = detail({ ...blobs, tagline: undefined, tags: [], choices: undefined, slug: 'other' });
    expect(container.querySelector('.games-tagline')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Tags' })).toBeNull();
    expect(screen.getByText('v2.1.0')).toBeVisible();
    expect(screen.getByText('31.4k plays')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Blobs' })).toBeInTheDocument();

    cleanup();
    const bare = detail({ ...blobs, tagline: undefined, tags: [], choices: undefined, slug: 'other', stats: {} });
    expect(bare.container.querySelector('.games-detail-meta')).toBeNull();
    expect(screen.getByRole('button', { name: 'Play Blobs' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });

  it('shows the puzzle tag for Blobs builds that predate genre metadata', () => {
    detail({ ...blobs, tags: [], choices: undefined });
    expect(screen.getByText('Puzzle')).toBeVisible();
  });

  it('shows published tags and stats and opens the selected action', () => {
    const play = vi.fn();
    detail(goblin, { onPlay: play });
    expect(screen.getByText('Dungeon')).toBeVisible();
    expect(screen.queryByText('5h 25m')).toBeNull();
    expect(screen.getByText('v2.0.0')).toBeVisible();
    expect(screen.getByText('2.4k plays')).toBeVisible();
    expect(screen.queryByLabelText('4.8 out of 5')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Play Goblin Cellar' }));
    expect(play).toHaveBeenCalledOnce();
  });

  it('shows published media for a game with a matching showcase slug', () => {
    const { container } = detail({
      ...goblin,
      coverUrl: '/thumbnail.png',
      trailerUrl: '/landscape.mp4',
    });
    expect(container.querySelector('img[src="/thumbnail.png"]')).not.toBeNull();
    expect(container.querySelectorAll('video')).toHaveLength(1);
    expect(container.querySelector('video')).toHaveAttribute('src', '/landscape.mp4');
    expect(container.querySelector('video')).toHaveAttribute('poster', '/thumbnail.png');
  });

  it('uses the responsive cover beneath a shared trailer without loading the original poster', () => {
    const sources = Object.fromEntries(
      ['avif', 'webp', 'png'].map((format) => [
        format,
        [
          { width: 320, path: `/small.${format}` },
          { width: 640, path: `/large.${format}` },
        ],
      ]),
    );
    const game = {
      ...curatedFixtures()[0]!,
      coverUrl: '/original.png',
      trailerUrl: '/trailer.mp4',
      coverImage: { width: 640, height: 360, sources },
    } as Parameters<typeof GameTrailer>[0]['game'];
    const { rerender } = render(<GameTrailer game={game} transparentPoster />);
    expect(screen.getByLabelText(`${game.title} trailer`).getAttribute('poster')).toMatch(/^data:image\/svg\+xml,/);
    rerender(<GameTrailer game={game} />);
    expect(screen.getByLabelText(`${game.title} trailer`)).toHaveAttribute('poster', '/large.webp');
  });

  it('loops the trailer with a transparent poster when no cover image exists', () => {
    const game = { ...curatedFixtures()[0]!, coverUrl: null, trailerUrl: '/landscape.mp4' };
    render(<GameTrailer game={game} transparentPoster />);
    const video = screen.getByLabelText(`${game.title} trailer`);
    expect(video).toHaveAttribute('loop');
    expect(video).not.toHaveAttribute('controls');
    expect(video.getAttribute('poster')).toMatch(/^data:image\/svg\+xml,/);
    expect(video).toHaveAttribute('preload', 'auto');
  });
});

// The ring colour is shared by the opened game's rail tab and panel, so it must be a palette token, never a literal.
it('rings the opened game in its leading tag colour', () => {
  const lead = detailOf(blobs).tags[0]!.color;
  expect(gameAccent(blobs)).toBe(lead);
  expect(gameAccent({ ...blobs, slug: 'other', tags: [], choices: undefined })).toBe('var(--green-b)');
});
