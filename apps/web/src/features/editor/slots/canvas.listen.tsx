import { useLayoutEffect, useRef } from 'react';

import { setTrackSource, takeMusic } from '../../../components/glass/asset-browser/track-player';
import { catalogueAsset, catalogueMediaUrl } from '../../../routes/catalogue/api';
import { useCarriedMusic } from '../carried-music';
import { useEditorShell } from '../shell';
import type { SoundRow } from './sound/SoundCard';

/** A song that runs in the panel when Play is pressed goes on over the game, whole and looped, until Edit. */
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
  return null;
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
