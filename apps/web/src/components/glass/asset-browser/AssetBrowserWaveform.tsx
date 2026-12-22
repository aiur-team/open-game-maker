import { useEffect, useRef, useState } from 'react';
import { CatalogueWaveform } from '../Catalogue';
import type { AssetBrowserItem, AssetBrowserWaveformLoader } from './types';

const emptyWaveform: readonly number[] = [];

type WaveformProps = { progress?: number; playing?: boolean; className?: string };

/** A sound's wave: the one its data brought, else one loaded when it comes into view. */
export function AssetBrowserWaveform({
  audio,
  load,
  ...wave
}: WaveformProps & { audio?: AssetBrowserItem['audio']; load?: AssetBrowserWaveformLoader }) {
  return !audio?.waveform && audio?.waveformUrl && load ? (
    <RemoteWaveform key={audio.waveformUrl} url={audio.waveformUrl} load={load} {...wave} />
  ) : (
    <CatalogueWaveform peaks={audio?.waveform ?? emptyWaveform} progress={wave.progress} className={wave.className} />
  );
}

function RemoteWaveform({
  url,
  load,
  progress,
  playing,
  className,
}: WaveformProps & { url: string; load: AssetBrowserWaveformLoader }) {
  const row = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [peaks, setPeaks] = useState<readonly number[]>();
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      rootMargin: '100px',
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const shouldLoad = (visible || playing) && !peaks;
  useEffect(() => {
    if (!shouldLoad) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const fetchPeaks = () => {
      void load(url, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result.pending) timeout = setTimeout(fetchPeaks, result.retryAfterMs ?? 3000);
          else setPeaks(result.peaks ?? emptyWaveform);
        })
        .catch(() => {
          if (!controller.signal.aborted) setPeaks(emptyWaveform);
        });
    };
    fetchPeaks();
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [load, shouldLoad, url]);
  return (
    <span ref={row}>
      <CatalogueWaveform peaks={peaks ?? emptyWaveform} progress={progress} className={className} />
    </span>
  );
}
