import { useEffect, useLayoutEffect, useRef } from 'react';

import { setTrackSource, takeMusic } from '../../../components/glass/asset-browser/track-player';
import { playSong } from '../../../lib/sound/listen';
import { catalogueAsset, catalogueMediaUrl } from '../../../routes/catalogue/api';
import { useCarriedMusic } from '../carried-music';
import { useEditorShell } from '../shell';
import type { SoundRow } from './sound/SoundCard';
import { catalogueTracks } from './sound/tracks';

/**
 * Music over the running game. A song that runs in the panel when Play is pressed goes on, whole and looped, until
 * Edit. Without one, a song that was picked for a place but is not in this build yet is heard there.
 */
export default function CarriedMusic() {
  const { playing, editor } = useEditorShell();
  const stop = useRef<() => void>(undefined);
  /* The panel closes in this same commit: a layout effect gets its player back into the page before the browser stops it. */
  useLayoutEffect(() => {
    const music = playing ? takeMusic() : undefined;
    if (!music) return;
    stop.current = carry(music);
    return () => stop.current?.();
  }, [playing]);
  /* As in the panel, a page over the editor stops the track. The game has its own music again after it. */
  useLayoutEffect(() => {
    if (editor.suspendEditorPortals) stop.current?.();
  }, [editor.suspendEditorPortals]);
  useStandIn();
  return null;
}

/** The game says which song it should play and has no file for: it plays here, and the game's own music is silent. */
function useStandIn() {
  const { playing, editor } = useEditorShell();
  const music = editor.frame?.state().playing?.music;
  const wanted = playing && !editor.suspendEditorPortals && music?.missing ? JSON.stringify(music) : undefined;
  useEffect(() => {
    if (wanted === undefined || useCarriedMusic.getState()) return;
    const { pick, vol, loop } = JSON.parse(wanted) as NonNullable<typeof music>;
    const request = new AbortController();
    const { signal } = request;
    const end = () => {
      if (signal.aborted) return;
      request.abort();
      useCarriedMusic.setState(false, true);
    };
    useCarriedMusic.setState(true, true);
    /* Where it can't be had, the game plays what it has. */
    void songFile(pick, signal)
      .then(({ url, sound }) => playSong(url, { sound, vol, loop }, signal))
      .catch(end);
    return end;
  }, [wanted]);
}

/** The whole song, or the short clip of it where its rights allow no more. */
async function songFile(pick: string, signal: AbortSignal) {
  const { previews, sound } = await catalogueAsset(pick, signal);
  const url = catalogueMediaUrl(previews.source) ?? (await catalogueTracks([pick], signal))[0]?.audio?.src;
  if (!url) throw new Error('The song has no file');
  return { url, sound };
}

function carry({ element, item }: NonNullable<ReturnType<typeof takeMusic>>): () => void {
  const request = new AbortController();
  const { signal } = request;
  const stop = () => {
    if (signal.aborted) return;
    request.abort();
    element.pause();
    element.removeAttribute('src');
    element.load();
    element.remove();
    useCarriedMusic.setState(false, true);
  };
  const play = (url: string) => {
    setTrackSource(element, url);
    return element.play();
  };
  /* The row has a short clip. Where the whole song can't be had, that clip goes on. */
  const playWhole = async () => {
    const clip = item.audio!.src!;
    const song = await catalogueAsset((item as SoundRow).asset, signal).then(
      ({ previews }) => catalogueMediaUrl(previews.source),
      () => undefined,
    );
    if (signal.aborted) return;
    if (song && song !== clip) await play(song).catch(() => (signal.aborted ? undefined : play(clip)));
    if (element.error) stop();
    else element.addEventListener('error', stop, { signal });
  };

  document.body.append(element);
  element.loop = true;
  useCarriedMusic.setState(true, true);
  void playWhole().catch(stop);
  return stop;
}
