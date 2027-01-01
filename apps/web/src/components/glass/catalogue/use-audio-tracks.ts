import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { fetchApiResource } from '../../../lib/api/origin';
import { AudioPreviewEngine, waveform } from './audio-preview-engine';

/** More than this loads only when the user asks for it: an original recording can be hundreds of megabytes. */
export const AUTO_LOAD_BYTES = 3_000_000;
export type Track = {
  url: string;
  title: string;
  pack: string;
  duration?: number;
  /** What is known before the sound itself loads. */
  peaks?: readonly number[];
  bytes?: number;
};

/** Every sound is fetched and decoded once while the page is open. */
function useSoundFiles() {
  const decoded = useRef(new Map<string, Promise<AudioBuffer>>());
  const leaving = useRef<AbortController>(undefined);
  useEffect(() => {
    const [controller, known] = [new AbortController(), decoded.current];
    leaving.current = controller;
    return () => {
      controller.abort();
      known.clear();
    };
  }, []);
  return useCallback((url: string, context: AudioContext) => {
    const known = decoded.current.get(url);
    if (known) return known;
    const buffer = fetchApiResource(url, { signal: leaving.current?.signal }).then(async (response) => {
      if (!response.ok) throw new Error('Audio unavailable');
      return context.decodeAudioData(await response.arrayBuffer());
    });
    decoded.current.set(url, buffer);
    buffer.catch(() => decoded.current.delete(url));
    return buffer;
  }, []);
}

/** Moves the time along while a sound plays, and stops at its end unless it loops. */
function usePlayhead({
  engine,
  playing,
  loop,
  duration,
  setTime,
  setPlaying,
}: {
  engine: RefObject<AudioPreviewEngine | null>;
  playing: boolean;
  loop: boolean;
  duration?: number;
  setTime(time: number): void;
  setPlaying(playing: boolean): void;
}) {
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      if (engine.current) {
        const position = engine.current.position;
        setTime(position);
        if (!loop && position >= (duration ?? Infinity)) {
          engine.current.pause();
          setPlaying(false);
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [engine, playing, loop, duration, setTime, setPlaying]);
}

/** Loads one or two sounds onto a shared clock and plays the selected one. */
export function useAudioTracks(tracks: readonly Track[], autoPlay: boolean) {
  const engine = useRef<AudioPreviewEngine | null>(null);
  const [buffers, setBuffers] = useState<readonly (AudioBuffer | undefined)[]>([]);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState(0);
  const [loop, setLoop] = useState(true);
  const [time, setTime] = useState(0);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState<number>();
  const first = tracks[0]?.url;
  // A comparison that only turns up beside the first track must not restart it: it loads when it is asked for.
  const chosen = autoPlay ? tracks[1]?.url : undefined;
  const latest = useRef<readonly Track[]>(tracks);
  latest.current = tracks;
  const load = useRef<{ join(index: number): Promise<boolean>; resume(): void } | undefined>(undefined);
  const decode = useSoundFiles();
  const peaks = useMemo(() => buffers.map((buffer) => buffer && waveform(buffer)), [buffers]);

  useEffect(() => {
    setBuffers([]);
    setError(false);
    setPlaying(false);
    setSelected(0);
    setTime(0);
    if (!first) return;
    setLoop(true);
    let context: AudioContext;
    try {
      context = new AudioContext();
    } catch {
      setError(true);
      return;
    }
    let live = true;
    const joined: (AudioBuffer | undefined)[] = [undefined, undefined];
    /** Loads a track once and puts it on the shared clock. */
    const join = async (index: number): Promise<boolean> => {
      const url = latest.current[index]?.url;
      if (!url) return false;
      setLoading(index);
      const buffer = await decode(url, context).catch(() => undefined);
      if (!live) return false;
      setLoading(undefined);
      if (!buffer) {
        setError(true);
        return false;
      }
      if (joined[index]) return true;
      joined[index] = buffer;
      if (engine.current) engine.current.addTrack(index, buffer);
      else {
        engine.current = new AudioPreviewEngine(context, [...joined]);
        engine.current.select(index);
        setSelected(index);
      }
      setBuffers([...joined]);
      return true;
    };
    load.current = { join, resume: () => void context.resume?.().catch(() => {}) };
    const start = async () => {
      if (chosen) {
        if (await join(1)) {
          await engine.current?.play();
          if (live) setPlaying(true);
        } else await join(0);
      } else if ((latest.current[0]?.bytes ?? 0) <= AUTO_LOAD_BYTES) await join(0);
    };
    void start().catch(() => {
      if (live) setError(true);
    });
    return () => {
      live = false;
      load.current = undefined;
      if (engine.current) engine.current.dispose();
      else void context.close().catch(() => {});
      engine.current = null;
    };
  }, [first, chosen, decode]);

  usePlayhead({ engine, playing, loop, duration: buffers[selected]?.duration, setTime, setPlaying });
  return {
    engine,
    load,
    buffers,
    peaks,
    playing,
    setPlaying,
    selected,
    setSelected,
    loop,
    setLoop,
    time,
    setTime,
    error,
    setError,
    loading,
  };
}
