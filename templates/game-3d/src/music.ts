import type { AssetLoader } from '@gm/sdk/assets';
import { createAudio } from '@gm/sdk/audio';
import { SeededRng } from '@gm/sdk/core';
import type { HostApi } from '@ogm/contracts';

type Picks = readonly { id: string }[];

/** The first pick this build carries. A pick that was only just added has no file until the next build. */
export function musicToPlay(picks: Picks, carries: (id: string) => boolean): string | null {
  return picks.find(({ id }) => carries(id))?.id ?? null;
}

/** Gets the build's files ready. It has no list of them until the maker picks a first asset, and then plays without. */
export async function loadFiles(loader: AssetLoader): Promise<void> {
  await loader.prepare();
  await loader.load().catch(() => undefined);
}

/** Whether this build has the file of an asset. */
export const carriedBy = (loader: AssetLoader) => (id: string) => {
  try {
    return Boolean(loader.resolve(id));
  } catch {
    return false;
  }
};

/** Plays the game's music, and another when the creator picks one: call what this returns after a change. */
export function startMusic(host: Pick<HostApi, 'settings'>, loader: AssetLoader, picks: () => Picks): () => void {
  const audio = createAudio({ rng: new SeededRng(1), loader });
  host.settings.onChange((settings) => audio.applySettings(settings));
  let playing: string | null = null;
  const update = () => {
    const next = musicToPlay(picks(), carriedBy(loader));
    if (next !== playing) audio.music(next);
    playing = next;
  };
  update();
  return update;
}
