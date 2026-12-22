import { describe, expect, it, vi } from 'vitest';

import { containedStagePoint, mountStagePreview } from './stage-preview';

describe('stage preview', () => {
  it('maps the visible picture rather than its letterbox bars', () => {
    expect(containedStagePoint({ x: 0.5, y: 0.1 }, 400, 400, 1600, 900)).toBeUndefined();
    expect(containedStagePoint({ x: 0.5, y: 0.21875 }, 400, 400, 1600, 900)).toEqual({ x: 0.5, y: 0 });
    expect(containedStagePoint({ x: 0.5, y: 0.5 }, 400, 400, 1600, 900)).toEqual({ x: 0.5, y: 0.5 });
  });
  it('shows a visual stage and disposes it', () => {
    const container = document.createElement('div');
    const onState = vi.fn();
    const controller = mountStagePreview(
      container,
      { kind: 'image', url: 'https://example.test/concept.webp' },
      onState,
    );
    expect(container.querySelector('img')?.src).toBe('https://example.test/concept.webp');
    expect(onState).not.toHaveBeenCalled();
    container.querySelector('img')!.dispatchEvent(new Event('load'));
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({
        bridgeState: 'ready',
        firstFrame: true,
        manifest: expect.objectContaining({ palette: { categories: [], items: [] } }),
      }),
    );
    controller.dispose();
    expect(container.children).toHaveLength(0);
  });
  it('plays a rendered clip with its poster', () => {
    const container = document.createElement('div');
    const onState = vi.fn();
    const controller = mountStagePreview(
      container,
      { kind: 'clip', url: 'https://example.test/clip.mp4', poster: 'https://example.test/poster.webp' },
      onState,
    );
    const video = container.querySelector('video');
    expect(video?.src).toBe('https://example.test/clip.mp4');
    expect(video?.poster).toBe('https://example.test/poster.webp');
    expect(video?.loop).toBe(true);
    expect(onState).not.toHaveBeenCalled();
    video!.dispatchEvent(new Event('loadeddata'));
    expect(onState).toHaveBeenCalledWith(expect.objectContaining({ firstFrame: true }));
    controller.dispose();
    expect(container.children).toHaveLength(0);
  });
  it('reports a broken stage once and never as ready, so the entry screen can offer retry', () => {
    const container = document.createElement('div');
    const onState = vi.fn();
    const controller = mountStagePreview(
      container,
      { kind: 'image', url: 'https://example.test/broken.webp' },
      onState,
    );
    const image = container.querySelector('img')!;
    image.dispatchEvent(new Event('error'));
    image.dispatchEvent(new Event('load'));
    expect(onState).toHaveBeenCalledOnce();
    expect(onState).toHaveBeenCalledWith({ bridgeState: 'error', dropped: 0 });
    controller.dispose();
  });
  it('reports a stalled stage instead of holding the entry screen forever', () => {
    vi.useFakeTimers();
    try {
      const onState = vi.fn();
      const container = document.createElement('div');
      const controller = mountStagePreview(
        container,
        { kind: 'image', url: 'https://example.test/stalled.webp' },
        onState,
      );
      vi.advanceTimersByTime(30_000);
      expect(onState).toHaveBeenCalledWith(expect.objectContaining({ bridgeState: 'error' }));
      container.querySelector('img')!.dispatchEvent(new Event('load'));
      expect(onState).toHaveBeenCalledTimes(1);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

it('loads protected stage media and its poster from the configured API origin', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  try {
    const { mountStagePreview: mount } = await import('./stage-preview');
    const container = document.createElement('div');
    const controller = mount(
      container,
      { kind: 'clip', url: '/blobs/sha256/clip', poster: '/blobs/sha256/poster' },
      vi.fn(),
    );
    try {
      const video = container.querySelector('video');
      expect(video?.src).toBe('https://api.example.test/blobs/sha256/clip');
      expect(video?.poster).toBe('https://api.example.test/blobs/sha256/poster');
      expect(video?.crossOrigin).toBe('use-credentials');
    } finally {
      controller.dispose();
    }
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
