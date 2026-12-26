import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useLayoutEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LoadingLayer, closestLoadingVariant } from './LoadingLayer';

const game = { title: 'Goblin Cellar' };
const art = (name: string) => `/api/v1/artifacts/media/d/game/build/media/${name}.png`;
const PORTRAIT_PHONE = '(max-width: 600px) and (orientation: portrait)';
const PORTRAIT_TABLET = '(orientation: portrait)';
const DESKTOP = '(min-width: 1440px)';
const LANDSCAPE_PHONE = '(max-width: 1000px)';
// The source a browser would pick for a bucket: the first one with that media query (none for the last bucket).
const sourceFor = (root: Element, media: string | null, type: string) =>
  [...root.querySelectorAll('.game-loading-art source')].find(
    (source) => source.getAttribute('media') === media && source.getAttribute('type') === type,
  );

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('LoadingLayer', () => {
  it('uses compressed loading artwork through authenticated media', () => {
    const portrait = '/api/v1/artifacts/media/d/game/build/media/p.webp';
    const landscape = '/api/v1/artifacts/media/d/game/build/media/l.avif';
    const view = render(<LoadingLayer game={{ ...game, loadingUrls: { portrait, landscape } }} />);
    expect(view.container.querySelector('.game-loading-art img')).toHaveAttribute('src', portrait);
    expect(sourceFor(view.container, DESKTOP, 'image/avif')).toHaveAttribute('srcset', landscape);
  });
  it('shows embedded-logo landscape artwork in a foreground and blurred fill without a logo', () => {
    const view = render(
      <LoadingLayer
        game={{ ...game, logoInArt: true, logoUrl: '/logo.png', loadingUrls: { landscape: art('landscape') } }}
      />,
    );
    expect(view.container.querySelector('.game-loading-logo-area')).toBeNull();
    expect(view.container.querySelector('.game-loading-art img')).toHaveAttribute(
      'src',
      `${art('landscape')}?loadingPreview=1`,
    );
    expect(view.container.querySelector('.game-loading-art-fill img')).toHaveAttribute(
      'src',
      `${art('landscape')}?loadingPreview=1`,
    );
  });
  it('covers the screen edge to edge when the logo is separate and both orientations have art', () => {
    // Kevin 2026-12-09 (open-games #1608): a phone whose shape differs from the art showed it squished between blurred bars.
    const both = { portrait: art('portrait'), landscape: art('landscape') };
    const separate = render(<LoadingLayer game={{ ...game, logoUrl: '/logo.png', loadingUrls: both }} />);
    expect(separate.container.querySelector('.game-loading-layer')).toHaveClass('is-cover');
    expect(separate.container.querySelector('.game-loading-art-fill')).toBeNull();
    cleanup();
    // A title painted into the art must stay whole, and landscape-only art would lose most of itself on a phone.
    for (const shown of [
      { ...game, logoInArt: true, loadingUrls: both },
      { ...game, logoUrl: '/logo.png', loadingUrls: { landscape: art('landscape') } },
    ]) {
      const view = render(<LoadingLayer game={shown} />);
      expect(view.container.querySelector('.game-loading-layer')).not.toHaveClass('is-cover');
      expect(view.container.querySelector('.game-loading-art-fill')).not.toBeNull();
      cleanup();
    }
  });
  it('holds a neutral screen until metadata and cold artwork are ready', () => {
    const view = render(<LoadingLayer game={game} metadataReady={false} />);
    expect(view.container.querySelector('.game-loading-layer')).toHaveClass('is-neutral');
    const withArt = { ...game, loadingUrls: { portrait: art('p'), landscape: art('l') } };
    view.rerender(<LoadingLayer game={withArt} />);
    expect(view.container.querySelector('.game-loading-layer')).toHaveClass('is-neutral');
    fireEvent.load(view.container.querySelector('.game-loading-art img')!);
    expect(view.container.querySelector('.game-loading-layer')).not.toHaveClass('is-neutral');
    view.rerender(
      <LoadingLayer game={{ ...withArt, loadingUrls: { portrait: art('new'), landscape: art('new-l') } }} />,
    );
    expect(view.container.querySelector('.game-loading-layer')).toHaveClass('is-neutral');
    fireEvent.error(view.container.querySelector('.game-loading-art img')!);
    expect(view.container.querySelector('.game-loading-layer')).not.toHaveClass('is-neutral');
  });
  it('immediately exposes byte progress as a percentage', () => {
    vi.useFakeTimers();
    const view = render(<LoadingLayer game={game} load={{ phase: 'ready', loaded: 0, total: 100, done: false }} />);

    expect(view.container.querySelector('[role="progressbar"][aria-label="Loading"]')).toHaveAttribute(
      'aria-valuenow',
      '0',
    );

    /* Core #2423: the library progress bar. */
    expect(view.container.querySelector('[role="progressbar"][aria-label="Loading"]')).toHaveClass(
      'ogm-glass-progress',
      'game-loading-progress',
    );

    view.rerender(<LoadingLayer game={game} load={{ phase: 'ready', loaded: 50, total: 100, done: false }} />);
    expect(view.container.querySelector('[role="progressbar"][aria-label="Loading"]')).toHaveAttribute(
      'aria-valuenow',
      '50',
    );

    view.rerender(<LoadingLayer game={game} load={{ phase: 'ready', loaded: 100, total: 100, done: false }} />);
    expect(view.container.querySelector('[role="progressbar"][aria-label="Loading"]')).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
  });

  it('uses orientation-specific artwork and keeps the screen until the first frame', () => {
    vi.useFakeTimers();
    const gameWithArt = { ...game, loadingUrls: { portrait: art('p'), landscape: art('l') } };
    const load = { phase: 'ready' as const, loaded: 100, total: 100, done: true };
    const view = render(<LoadingLayer game={gameWithArt} load={load} firstFrame={false} />);
    expect(sourceFor(view.container, DESKTOP, 'image/png')).toHaveAttribute('srcset', `${art('l')}?loadingPreview=1`);
    expect(view.container.querySelector('picture img')).toHaveAttribute('src', `${art('p')}?loadingPreview=1`);
    expect(view.container.querySelector('.game-loading-layer')).not.toHaveClass('is-done');
    view.rerender(<LoadingLayer game={gameWithArt} load={load} firstFrame />);
    act(() => vi.advanceTimersByTime(50));
    expect(view.container.querySelector('.game-loading-layer')).toHaveClass('is-done');
  });

  it('selects optimized loading image variants for each orientation', () => {
    const image = (path: string) => ({
      width: 640,
      height: 360,
      sources: {
        avif: [{ width: 320, path: `${path}.avif` }],
        webp: [{ width: 320, path: `${path}.webp` }],
        png: [
          { width: 320, path: `${path}.png` },
          { width: 1440, path: `${path}-large.png` },
        ],
      },
    });
    const view = render(
      <LoadingLayer
        game={{
          ...game,
          loadingUrls: { portrait: art('p'), landscape: art('l') },
          loadingImages: { portrait: image('/p'), landscape: image('/l') },
        }}
      />,
    );
    for (const media of [DESKTOP, LANDSCAPE_PHONE, null])
      expect(sourceFor(view.container, media, 'image/avif')).toHaveAttribute('srcset', '/l.avif 320w');
    for (const media of [PORTRAIT_PHONE, PORTRAIT_TABLET])
      expect(sourceFor(view.container, media, 'image/avif')).toHaveAttribute('srcset', '/p.avif 320w');
    expect(view.container.querySelector('.game-loading-art img')).toHaveAttribute(
      'src',
      `${art('p')}?loadingPreview=1`,
    );
    expect(view.container.querySelector('.game-loading-art img')).not.toHaveAttribute('srcset');
    expect(sourceFor(view.container, DESKTOP, 'image/png')).toHaveAttribute('srcset', `${art('l')}?loadingPreview=1`);
    expect(sourceFor(view.container, PORTRAIT_PHONE, 'image/png')).toHaveAttribute(
      'srcset',
      `${art('p')}?loadingPreview=1`,
    );
    expect(view.container.querySelector('.game-loading-layer')).toHaveClass('is-neutral');
    fireEvent.load(view.container.querySelector('.game-loading-art img')!);
    expect(view.container.querySelector('.game-loading-layer')).not.toHaveClass('is-neutral');
  });

  it('uses the bounded proxy when a build has no small PNG variant', () => {
    const image = {
      width: 1440,
      height: 2560,
      sources: {
        avif: [{ width: 1440, path: '/large.avif' }],
        webp: [{ width: 1440, path: '/large.webp' }],
        png: [{ width: 1440, path: '/large.png' }],
      },
    };
    const view = render(
      <LoadingLayer
        game={{ ...game, loadingUrls: { landscape: art('loading') }, loadingImages: { landscape: image } }}
      />,
    );
    expect(view.container.querySelector('.game-loading-art img')).toHaveAttribute(
      'src',
      `${art('loading')}?loadingPreview=1`,
    );
    expect(view.container.querySelector('.game-loading-art img')).not.toHaveAttribute('srcset');
  });

  it('routes legacy games-origin artwork through the authenticated bounded proxy', () => {
    vi.stubEnv('VITE_GAMES_ORIGIN', 'https://games.example.test');
    const view = render(
      <LoadingLayer
        game={{ ...game, loadingUrls: { landscape: 'https://games.example.test/g/game/build/media/loading.png' } }}
      />,
    );
    expect(view.container.querySelector('.game-loading-art img')).toHaveAttribute(
      'src',
      `${art('loading')}?loadingPreview=1`,
    );
    const digest = 'a'.repeat(64);
    view.rerender(
      <LoadingLayer
        gameId="game"
        buildId="build"
        game={{ ...game, loadingUrls: { landscape: `https://games.example.test/a/${digest}.png` } }}
      />,
    );
    expect(view.container.querySelector('.game-loading-art img')).toHaveAttribute(
      'src',
      `/api/v1/artifacts/media/d/game/build/a/${digest}.png?loadingPreview=1`,
    );
  });

  it('returns before paint when another frame starts after the fade', () => {
    vi.useFakeTimers();
    const seen: boolean[] = [];
    const done = { phase: 'ready' as const, loaded: 10, total: 10, done: true };
    function Probe({ loading }: { loading: boolean }) {
      const root = useRef<HTMLDivElement>(null);
      useLayoutEffect(() => {
        if (loading) seen.push(root.current?.querySelector('.game-loading-layer') !== null);
      }, [loading]);
      return (
        <div ref={root}>
          <LoadingLayer game={game} load={{ ...done, done: !loading }} firstFrame={!loading} />
        </div>
      );
    }
    const view = render(<Probe loading={false} />);
    act(() => vi.advanceTimersByTime(50));
    act(() => vi.advanceTimersByTime(250));
    expect(view.container.querySelector('.game-loading-layer')).toBeNull();
    view.rerender(<Probe loading />);
    expect(seen).toEqual([true]);
  });

  it('shows the game logo while loading', () => {
    const view = render(<LoadingLayer game={{ ...game, logoUrl: '/logo.png' }} />);
    expect(view.container.querySelector('.game-loading-logo')).toHaveAttribute('src', '/logo.png');
    expect(view.container.querySelectorAll('.game-loading-logo')).toHaveLength(1);
    expect(view.container.querySelector('.game-loading-logo')?.parentElement).toHaveClass('game-loading-logo-area');
  });

  it('keeps an optimized logo inside the centered loading area', () => {
    const logoImage = {
      width: 640,
      height: 360,
      sources: {
        avif: [{ width: 640, path: '/logo.avif' }],
        webp: [{ width: 640, path: '/logo.webp' }],
        png: [{ width: 640, path: '/logo.png' }],
      },
    };
    const view = render(<LoadingLayer game={{ ...game, logoUrl: '/logo.png', logoImage }} />);
    const picture = view.container.querySelector('.game-loading-logo-area picture');
    expect(picture?.querySelector('.game-loading-logo')).toHaveAttribute('src', '/logo.webp');
    expect(view.container.querySelectorAll('.game-loading-logo')).toHaveLength(1);
  });

  it('keeps the layer over the live game for its fade, then removes it', () => {
    vi.useFakeTimers();
    const view = render(<LoadingLayer game={game} load={{ phase: 'ready', loaded: 50, total: 100, done: false }} />);
    act(() => vi.advanceTimersByTime(150));

    view.rerender(
      <LoadingLayer game={game} load={{ phase: 'ready', loaded: 50, total: 100, done: true }} firstFrame />,
    );
    act(() => vi.advanceTimersByTime(50));
    expect(view.container.querySelector('[role="progressbar"]')?.closest('.game-loading-layer')).toHaveClass('is-done');

    act(() => vi.advanceTimersByTime(250));
    expect(view.container.querySelector('[role="progressbar"][aria-label="Loading"]')).toBeNull();
  });

  it('removes the layer without a fade when reduced motion is requested', () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    );
    const view = render(<LoadingLayer game={game} load={{ phase: 'ready', loaded: 50, total: 100, done: false }} />);
    act(() => vi.advanceTimersByTime(150));

    view.rerender(
      <LoadingLayer game={game} load={{ phase: 'ready', loaded: 50, total: 100, done: true }} firstFrame />,
    );
    act(() => vi.advanceTimersByTime(50));

    expect(view.container.querySelector('[role="progressbar"][aria-label="Loading"]')).toBeNull();
  });

  it('shows each of the five staged aspect variants on its own screen shape', () => {
    const variant = (name: string) => ({
      width: 640,
      height: 360,
      sources: {
        avif: [{ width: 320, path: `/${name}.avif` }],
        webp: [{ width: 320, path: `/${name}.webp` }],
        png: [{ width: 320, path: `/${name}.png` }],
      },
    });
    const shapes = ['phone-portrait', 'phone-landscape', 'tablet-portrait', 'tablet-landscape', 'desktop'] as const;
    const view = render(
      <LoadingLayer
        game={{
          ...game,
          loadingUrls: { portrait: art('p'), landscape: art('l') },
          slotImages: { loading: Object.fromEntries(shapes.map((shape) => [shape, variant(shape)])) },
        }}
      />,
    );
    const expected: Array<[string | null, string]> = [
      [PORTRAIT_PHONE, 'phone-portrait'],
      [PORTRAIT_TABLET, 'tablet-portrait'],
      [DESKTOP, 'desktop'],
      [LANDSCAPE_PHONE, 'phone-landscape'],
      [null, 'tablet-landscape'],
    ];
    for (const [media, name] of expected) {
      expect(sourceFor(view.container, media, 'image/avif')).toHaveAttribute('srcset', `/${name}.avif 320w`);
      expect(sourceFor(view.container, media, 'image/png')).toHaveAttribute('srcset', `/${name}.png 320w`);
    }
    expect(view.container.querySelector('.game-loading-art img')).toHaveAttribute('src', '/phone-portrait.webp');
  });

  it('fills shapes a build did not stage from its portrait/landscape pair', () => {
    const variant = (name: string) => ({
      width: 640,
      height: 360,
      sources: {
        avif: [{ width: 320, path: `/${name}.avif` }],
        webp: [{ width: 320, path: `/${name}.webp` }],
        png: [{ width: 320, path: `/${name}.png` }],
      },
    });
    const view = render(
      <LoadingLayer
        game={{
          ...game,
          loadingUrls: { portrait: art('p'), landscape: art('l') },
          slotImages: { loading: { 'phone-portrait': variant('phone-portrait') } },
        }}
      />,
    );
    expect(sourceFor(view.container, PORTRAIT_PHONE, 'image/avif')).toHaveAttribute(
      'srcset',
      '/phone-portrait.avif 320w',
    );
    expect(sourceFor(view.container, PORTRAIT_TABLET, 'image/avif')).toHaveAttribute(
      'srcset',
      '/phone-portrait.avif 320w',
    );
    for (const media of [DESKTOP, LANDSCAPE_PHONE, null])
      expect(sourceFor(view.container, media, 'image/png')).toHaveAttribute('srcset', `${art('l')}?loadingPreview=1`);
  });

  it('shows staged artwork for a game without legacy loading fields and holds neutral until it loads', () => {
    const variant = {
      width: 640,
      height: 360,
      sources: {
        avif: [{ width: 320, path: '/desktop.avif' }],
        webp: [{ width: 320, path: '/desktop.webp' }],
        png: [{ width: 320, path: '/desktop.png' }],
      },
    };
    const view = render(<LoadingLayer game={{ ...game, slotImages: { loading: { desktop: variant } } }} />);
    expect(view.container.querySelector('.game-loading-art img')).toHaveAttribute('src', '/desktop.webp');
    expect(view.container.querySelector('.game-loading-layer')).toHaveClass('is-neutral');
    fireEvent.load(view.container.querySelector('.game-loading-art img')!);
    expect(view.container.querySelector('.game-loading-layer')).not.toHaveClass('is-neutral');
  });
});

describe('closestLoadingVariant', () => {
  const all = ['phone-portrait', 'phone-landscape', 'tablet-portrait', 'tablet-landscape', 'desktop'] as const;

  it.each(all)('picks the %s variant when all five are staged', (shape) => {
    expect(closestLoadingVariant(shape, all)).toBe(shape);
  });

  it.each([
    ['phone-portrait', 'phone-portrait'],
    ['tablet-portrait', 'phone-portrait'],
    ['phone-landscape', 'desktop'],
    ['tablet-landscape', 'desktop'],
    ['desktop', 'desktop'],
  ] as const)('falls back from %s to the %s half of a portrait/landscape pair', (shape, picked) => {
    expect(closestLoadingVariant(shape, ['phone-portrait', 'desktop'])).toBe(picked);
  });

  it('uses a lone landscape variant everywhere and the nearest size within an orientation', () => {
    expect(closestLoadingVariant('phone-portrait', ['desktop'])).toBe('desktop');
    expect(closestLoadingVariant('phone-landscape', ['tablet-landscape', 'desktop'])).toBe('tablet-landscape');
    expect(closestLoadingVariant('tablet-portrait', ['phone-portrait', 'tablet-landscape'])).toBe('phone-portrait');
  });
});
