import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AssetBrowserTracks } from './AssetBrowserTracks';
import { stubAudio } from './audio.testing';
import { reviewOf } from './browser.testing';
import type { AssetBrowserItem } from './types';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const track = (name: string): AssetBrowserItem => ({ id: name, name, kind: 'music', audio: { src: `/${name}.mp3` } });
const List = ({ names }: { names: string[] }) => (
  <AssetBrowserTracks
    tracks={names.map(track)}
    selected={new Set()}
    onToggle={vi.fn()}
    itemReview={reviewOf}
    onReview={vi.fn()}
  />
);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('the track player', () => {
  it('plays one track at a time, whichever list it is in', () => {
    const sounding = stubAudio();
    render(
      <>
        <List names={['dawn', 'dusk']} />
        <List names={['night']} />
      </>,
    );
    press('Play dawn');
    expect(sounding()).toEqual(['/dawn.mp3']);
    press('Play dusk');
    expect(sounding()).toEqual(['/dusk.mp3']);
    press('Play night');
    expect(sounding()).toEqual(['/night.mp3']);
    // The first list shows that its track stopped, and can start it again.
    press('Play dusk');
    expect(sounding()).toEqual(['/dusk.mp3']);
    expect(screen.getByRole('button', { name: 'Play night' })).toBeEnabled();
    press('Pause dusk');
    expect(sounding()).toEqual([]);
  });

  it('stops a track that leaves its list, or whose list closes', () => {
    const sounding = stubAudio();
    const view = render(<List names={['dawn', 'dusk']} />);
    press('Play dawn');
    view.rerender(<List names={['dusk']} />);
    expect(sounding()).toEqual([]);
    press('Play dusk');
    view.unmount();
    expect(sounding()).toEqual([]);
  });
});
