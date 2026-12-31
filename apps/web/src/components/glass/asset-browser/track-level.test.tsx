import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { FakeAudioContext } from '../../../test/audio-mock';
import { stubAudio } from './audio.testing';
import { reviewOf } from './browser.testing';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/* Web Audio plays another origin's file as silence, with no error, unless it was asked for with CORS from the start. */
it('plays a row from the API’s origin with CORS, at the level measured in its file', async () => {
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  vi.resetModules();
  const { AssetBrowserTracks } = await import('./AssetBrowserTracks');
  const { asBrowserItem } = await import('../../asset-browser/data');
  stubAudio();
  const asset = {
    ...{ id: 'dawn', title: 'dawn', kind: 'music', license: 'CC0-1.0', aiGenerated: false, usedIn: [] },
    pack: { id: 'pack', title: 'Pack' },
    rights: { uses: ['in-game'], attribution: null },
    previews: { clip: '/api/catalog/assets/dawn/media/clip' },
    sound: { lufs: -8.9, peak: -0.1 },
  };
  const asked: unknown[] = [];
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!;
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, url) {
    asked.push([url, this.crossOrigin]);
    src.set!.call(this, url);
  });
  render(
    <AssetBrowserTracks
      tracks={[asBrowserItem(asset)]}
      selected={new Set()}
      onToggle={vi.fn()}
      itemReview={reviewOf}
      onReview={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Play dawn' }));
  expect(asked).toEqual([['https://api.example.test/api/catalog/assets/dawn/media/clip', 'use-credentials']]);
  expect(FakeAudioContext.last!.gains.at(-1)!.gain.value).toBeCloseTo(0.45 * 0.442, 3);
});
