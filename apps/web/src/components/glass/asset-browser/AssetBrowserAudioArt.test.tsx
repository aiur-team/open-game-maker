import { fireEvent, render } from '@testing-library/react';
import { expect, it } from 'vitest';

import { AssetBrowserAudioArt } from './AssetBrowserAudioArt';
import { BrowserImage } from './AssetBrowserCards';

const drawn = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('.asset-browser-audio-art')?.style.getPropertyValue('--asset-browser-art');
const art = (key: string) => drawn(render(<AssetBrowserAudioArt artKey={key} />).container);

it('draws one key the same way every time, and spreads keys over the designs and colours', () => {
  expect(art('chiptune-pack-1')).toBe(art('chiptune-pack-1'));
  const packs = Array.from({ length: 60 }, (_, index) => art(`sidetrax-${index}`)!);
  expect(new Set(packs.map((value) => value.match(/art-(\w+)/)![1])).size).toBe(5);
  expect(new Set(packs.map((value) => value.match(/gradient-(\d+)/)![1])).size).toBe(12);
  expect(new Set(packs).size).toBeGreaterThan(30);
});

it('gives way to a real cover, and comes back when that cover cannot load', () => {
  const { container } = render(<BrowserImage image={{ src: '/cover.png' }} artKey="pack" />);
  expect(drawn(container)).toBeUndefined();
  fireEvent.error(container.querySelector('img')!);
  expect(container.querySelector('img')).toBeNull();
  expect(drawn(container)).toBe(art('pack'));
});
