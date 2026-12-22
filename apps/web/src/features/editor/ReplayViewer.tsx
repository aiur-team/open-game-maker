import { useEffect, useMemo, useRef, useState } from 'react';

import { parseReplay, type ReplayRecord } from '@gm/host';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb, GlassPane, GlassSlider } from '../../components/glass';

import type { GameFrameController } from './frame';
import './replay-viewer.css';

/** The editor's Replay toggle and, while open, the viewer beside it. */
export function ReplayControls({
  frame,
  open,
  onOpenChange,
}: {
  frame: GameFrameController;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  return (
    <>
      <GlassButton className="replay-viewer-toggle" onClick={() => onOpenChange(!open)} aria-expanded={open}>
        Replay
      </GlassButton>
      {open && <ReplayViewer frame={frame} onClose={() => onOpenChange(false)} />}
    </>
  );
}

/** A compact editor panel that scrubs the running game using the replay's original assets. */
export function ReplayViewer({ frame, onClose }: { frame: GameFrameController; onClose(): void }) {
  const [replay, setReplay] = useState<ReplayRecord>();
  const [tick, setTick] = useState(0);
  const [error, setError] = useState('');
  const [seeking, setSeeking] = useState(false);
  const activeSeek = useRef(false);
  const mounted = useRef(true);
  const resumeAfterSeek = useRef(false);
  const lastTick = replay?.keyframes.at(-1)?.tick ?? replay?.inputs.at(-1)?.tick ?? 0;
  const markers = useMemo(() => replay?.events ?? [], [replay]);

  useEffect(() => {
    mounted.current = true;
    frame.pause();
    return () => {
      mounted.current = false;
      if (activeSeek.current) resumeAfterSeek.current = true;
      else frame.resume();
    };
  }, [frame]);

  const load = async (file?: File) => {
    if (!file || activeSeek.current) return;
    try {
      const content = await file.text();
      if (activeSeek.current) return;
      const next = parseReplay(JSON.parse(content));
      if (!next.meta.replayable) throw new Error('This replay cannot be played deterministically.');
      if (!frame.seekReplay) throw new Error('This game build does not support replay playback.');
      if (!mounted.current) return;
      setReplay(next);
      setTick(next.keyframes[0]?.tick ?? 0);
      setError('');
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'Could not read replay.');
    }
  };

  const seek = async (target: number) => {
    if (activeSeek.current || !replay || !frame.seekReplay) return;
    activeSeek.current = true;
    setTick(target);
    setSeeking(true);
    setError('');
    try {
      await frame.seekReplay(replay, target);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'Could not seek replay.');
    } finally {
      activeSeek.current = false;
      if (resumeAfterSeek.current) {
        resumeAfterSeek.current = false;
        frame.resume();
      } else if (mounted.current) setSeeking(false);
    }
  };

  return (
    <GlassPane strong role="region" className="replay-viewer" aria-label="Replay viewer">
      <header className="replay-viewer-header">
        <h2>Replay</h2>
        <GlassOrb size="sm" aria-label="Close replay viewer" disabled={seeking} onClick={onClose}>
          <Icon name="close" />
        </GlassOrb>
      </header>
      <label className="replay-viewer-file">
        Open replay
        <input
          type="file"
          accept="application/json,.json"
          disabled={seeking}
          onChange={(event) => void load(event.currentTarget.files?.[0])}
        />
      </label>
      {replay ? (
        <>
          <GlassSlider
            aria-label="Replay position"
            min={replay.keyframes[0]?.tick ?? 0}
            max={lastTick}
            step={1}
            value={Math.min(tick, lastTick)}
            disabled={seeking || lastTick === (replay.keyframes[0]?.tick ?? 0)}
            onChange={(event) => void seek(Number(event.currentTarget.value))}
          />
          <output>{tick}</output>
          <nav className="replay-viewer-events" aria-label="Replay events">
            {markers.map((event, index) => (
              <GlassButton
                key={`${event.tick}-${event.kind}-${index}`}
                size="sm"
                disabled={seeking}
                onClick={() => void seek(event.tick)}
              >
                {event.kind} · {event.tick}
              </GlassButton>
            ))}
          </nav>
        </>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </GlassPane>
  );
}
