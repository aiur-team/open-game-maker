import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubAudio } from '../../../components/glass/asset-browser/audio.testing';
import { useCarriedMusic } from '../carried-music';
import { allowWhole, card, media, open, pick, type EditorProps } from './sound/sound.testing';

const song = vi.hoisted(() => ({ play: vi.fn<(...song: unknown[]) => Promise<void>>() }));
vi.mock('../../../lib/sound/listen', () => ({ listen: vi.fn(), playSong: song.play }));
vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

beforeEach(() => {
  localStorage.clear();
  allowWhole(true);
  song.play.mockReset().mockResolvedValue(undefined);
  stubAudio();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('what the running game plays', () => {
  const bar = (playing: boolean) => ({ disabled: false, playing, onPlay: vi.fn(), onEdit: vi.fn(), saved: 'Saved' });
  const plays = (playing: object) =>
    ({ state: () => ({ playing: { missing: [], ...playing } }) }) as unknown as NonNullable<EditorProps['frame']>;
  const music = (control: string, name: string, more = {}) => ({ control, pick: pick(name).id, ...more });
  const marked = () =>
    screen.queryAllByRole('img', { name: 'Playing in the game' }).map((mark) => mark.closest('.ab-track'));

  it('marks its row, moves with the song, and marks nothing for a build that does not tell', async () => {
    const { show } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    expect(marked()).toEqual([]);
    show({ frame: plays({ music: music('music.floors', 'dark-whispers') }) });
    expect(marked()).toEqual([card('Floors').getByText('Dark Whispers').closest('.ab-track')]);
    show({ frame: plays({ music: music('music.boss', 'cursed-kingdoms') }) });
    expect(marked()).toEqual([card('Boss floor').getByText('Cursed Kingdoms').closest('.ab-track')]);
    show({ frame: plays({ music: null }) });
    expect(marked()).toEqual([]);
  });

  it('marks an effect only for a moment, and one that waits for the next version until then', async () => {
    const { show } = open('Goblin Cellar', { chip: 'Effects' });
    await card('Sword').findByText('0.4 s');
    const [control, name] = ['sfx.sword', 'sword'];
    const frame = plays({
      ...{ music: null, effects: [music(control, name, { missing: true })] },
      missing: [`${control} ${pick(name).id}`],
    });
    show({ frame });
    expect(marked()).toHaveLength(1);
    await waitFor(() => expect(marked()).toEqual([]), { timeout: 2_000 });
    expect(card('Sword').getByRole('img', { name: 'In the next version' })).toBeVisible();
  });

  it('is replaced by a song the build has no file for, with its gain and loop, and comes back', async () => {
    const { show } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    const missing = plays({ music: music('music.floors', 'dark-whispers', { missing: true, vol: 0.4, loop: [2, 8] }) });
    show({ frame: missing });
    expect(useCarriedMusic.getState()).toBe(false);
    show({ frame: missing, bar: bar(true) });
    expect(useCarriedMusic.getState()).toBe(true);
    await waitFor(() => expect(song.play).toHaveBeenCalledOnce());
    const [url, how, signal] = song.play.mock.lastCall as [string, object, AbortSignal];
    expect(url).toBe(media('whole-dark-whispers'));
    expect(how).toMatchObject({ vol: 0.4, loop: [2, 8] });
    show({ frame: missing, bar: bar(true) });
    expect(song.play).toHaveBeenCalledOnce();
    expect(signal.aborted).toBe(false);
    show({ frame: plays({ music: music('music.boss', 'cursed-kingdoms') }), bar: bar(true) });
    expect(signal.aborted).toBe(true);
    expect(useCarriedMusic.getState()).toBe(false);
  });

  it('stays as it is when the new song cannot be had', async () => {
    song.play.mockRejectedValue(new Error('HTTP 404'));
    const { show } = open('Goblin Cellar');
    await screen.findByText('Dark Whispers');
    const missing = plays({ music: music('music.floors', 'dark-whispers', { missing: true }) });
    show({ frame: missing, bar: bar(true) });
    await waitFor(() => expect(useCarriedMusic.getState()).toBe(false));
    expect(song.play).toHaveBeenCalledOnce();
  });
});
