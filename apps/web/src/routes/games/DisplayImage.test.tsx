import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DisplayImage } from './DisplayImage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const image = (name: string) => ({
  width: 640,
  height: 360,
  sources: {
    avif: [{ width: 320, path: `/${name}-320.avif` }],
    webp: [
      { width: 640, path: `/${name}-640.webp` },
      { width: 320, path: `/${name}-320.webp` },
    ],
    png: [{ width: 320, path: `/${name}-320.png` }],
  },
});

function load(img: HTMLImageElement) {
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 640 });
  fireEvent.load(img);
}

function stubDecode() {
  const pending: Array<() => void> = [];
  const original = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    writable: true,
    value: vi.fn(() => new Promise<void>((resolve) => pending.push(resolve))),
  });
  return {
    pending,
    restore() {
      if (original) Object.defineProperty(HTMLImageElement.prototype, 'decode', original);
      else Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
    },
  };
}

describe('display images', () => {
  // Kevin's list showed the cached build's logo, then the live list named a new build and the logo went blank (#1312).
  it('keeps the shown art on screen until the changed art has loaded', () => {
    const { container, rerender } = render(
      <DisplayImage className="game-logo" src="/old.png" image={image('old')} sizes="100vw" keepShown />,
    );
    const old = container.querySelector('img')!;
    load(old);

    rerender(<DisplayImage className="game-logo" src="/new.png" sizes="100vw" keepShown />);
    const imgs = [...container.querySelectorAll('img')];
    expect(imgs).toHaveLength(2);
    expect(imgs[0]).toHaveAttribute('src', '/new.png');
    // The very element already showing the art is kept, so nothing reloads or flashes.
    expect(imgs[1]).toBe(old);
    expect(old).toHaveClass('game-logo', 'is-held');

    load(imgs[0]!);
    expect([...container.querySelectorAll('img')]).toEqual([imgs[0]]);
  });

  it('keeps the shown art through a second change made before the first one loaded', () => {
    const { container, rerender } = render(<DisplayImage className="game-logo" src="/a.png" sizes="100vw" keepShown />);
    const shown = container.querySelector('img')!;
    load(shown);
    rerender(<DisplayImage className="game-logo" src="/b.png" sizes="100vw" keepShown />);
    rerender(<DisplayImage className="game-logo" src="/c.png" sizes="100vw" keepShown />);
    const imgs = [...container.querySelectorAll('img')];
    expect(imgs.map((img) => img.getAttribute('src'))).toEqual(['/c.png', '/a.png']);
    expect(imgs[1]).toBe(shown);
  });

  it('keeps nothing extra when the art was never shown', () => {
    const { container, rerender } = render(
      <DisplayImage className="game-logo" src="/old.png" sizes="100vw" keepShown />,
    );
    rerender(<DisplayImage className="game-logo" src="/new.png" sizes="100vw" keepShown />);
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it('paints the smallest variant behind a loading cover, never a blank card', () => {
    const { container } = render(
      <DisplayImage className="game-cover-image" src="/cover.png" image={image('cover')} sizes="100vw" placeholder />,
    );
    const img = container.querySelector('img')!;
    expect(img.style.backgroundImage).toBe('url("/cover-320.webp")');

    load(img);
    expect(img.style.backgroundImage).toBe('');
  });
});

describe('display image decode and size changes', () => {
  it('keeps the same logo element visible while a new size loads and decodes', async () => {
    const decode = stubDecode();
    try {
      const { container, rerender } = render(
        <DisplayImage className="game-logo" src="/logo.png" image={image('logo')} sizes="45vw" keepShown />,
      );
      const first = container.querySelector('img')!;
      load(first);
      await act(async () => {
        decode.pending.shift()?.();
        await Promise.resolve();
      });

      rerender(<DisplayImage className="game-logo" src="/logo.png" image={image('logo')} sizes="80vw" keepShown />);
      const imgs = [...container.querySelectorAll('img')];
      expect(imgs).toHaveLength(2);
      expect(imgs[0]).toBe(first);
      expect(first).toHaveAttribute('sizes', '45vw');
      expect(first.style.opacity).toBe('');
      expect(imgs[1]).toHaveClass('game-logo', 'is-preloading');
      expect(imgs[1]!.style.opacity).toBe('0');

      load(imgs[1]!);
      // Still keeps the old size until decode finishes.
      expect(first).toHaveAttribute('sizes', '45vw');
      expect(container.querySelectorAll('img')).toHaveLength(2);

      await act(async () => {
        decode.pending.shift()?.();
        await Promise.resolve();
      });
      expect([...container.querySelectorAll('img')]).toEqual([first]);
      expect(first).toHaveAttribute('sizes', '80vw');
      expect(first.style.opacity).toBe('');
    } finally {
      decode.restore();
    }
  });

  it('waits for decode and ignores stale decodes when art changes', async () => {
    const decode = stubDecode();
    try {
      const { container, rerender } = render(
        <DisplayImage className="game-logo" src="/a.png" sizes="45vw" keepShown />,
      );
      const first = container.querySelector('img')!;
      load(first);
      await act(async () => {
        decode.pending.shift()?.();
        await Promise.resolve();
      });

      rerender(<DisplayImage className="game-logo" src="/b.png" sizes="80vw" keepShown />);
      load(container.querySelectorAll('img')[0]!);
      expect(container.querySelector('img.is-held')).toBe(first);
      const resolveB = decode.pending.shift()!;

      rerender(<DisplayImage className="game-logo" src="/c.png" sizes="80vw" keepShown />);
      await act(async () => {
        resolveB();
        await Promise.resolve();
      });
      const imgs = [...container.querySelectorAll('img')];
      expect(imgs.map((img) => img.getAttribute('src'))).toEqual(['/c.png', '/a.png']);
      expect(imgs[1]).toBe(first);
    } finally {
      decode.restore();
    }
  });
});
