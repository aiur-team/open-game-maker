import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import { GlassOrb } from './Glass';
import { moveVideoPreservingPlayback } from './trailer-fullscreen';

const AUTO_HIDE_MS = 3500;
const SWIPE_THRESHOLD_PX = 64;
const SWIPE_START_PX = 12;

function swipeMetrics(dx: number, dy: number, rotated: boolean): { down: number; across: number } {
  if (!rotated) return { down: dy, across: Math.abs(dx) };
  return dy >= -dx ? { down: dy, across: Math.abs(dx) } : { down: -dx, across: Math.abs(dy) };
}

function TrailerFullscreenChrome({
  visible,
  paused,
  rotated,
  currentTime,
  duration,
  onTogglePause,
  onSeek,
  onClose,
}: {
  visible: boolean;
  paused: boolean;
  rotated: boolean;
  currentTime: number;
  duration: number;
  onTogglePause(): void;
  onSeek(nextTime: number): void;
  onClose(): void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const scrubbingRef = useRef<number | null>(null);

  const seekFromClient = (clientX: number, clientY: number) => {
    const track = trackRef.current;
    if (!track || duration <= 0) return;
    const rect = track.getBoundingClientRect();
    const span = rotated ? rect.height : rect.width;
    if (span <= 0) return;
    const offset = rotated ? clientY - rect.top : clientX - rect.left;
    const ratio = Math.min(1, Math.max(0, offset / span));
    onSeek(ratio * duration);
  };

  const onScrubStart = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    scrubbingRef.current = event.pointerId;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not have an active pointer id.
    }
    seekFromClient(event.clientX, event.clientY);
  };

  const onScrubMove = (event: PointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current !== event.pointerId) return;
    event.stopPropagation();
    seekFromClient(event.clientX, event.clientY);
  };

  const onScrubEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current !== event.pointerId) return;
    event.stopPropagation();
    scrubbingRef.current = null;
  };

  const onScrubKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (duration <= 0 || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = event.key === 'ArrowRight' ? 5 : -5;
    onSeek(Math.min(duration, Math.max(0, currentTime + delta)));
  };

  const progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

  return (
    <div className="ogm-trailer-fs-chrome" aria-hidden={!visible || undefined} inert={!visible}>
      <div className="ogm-trailer-fs-top">
        <GlassOrb
          className="ogm-trailer-fs-close"
          aria-label="Close"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
        >
          <Icon name="canvasClose" size={18} />
        </GlassOrb>
      </div>
      <div
        className="ogm-trailer-fs-bar"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <GlassOrb className="ogm-trailer-fs-pause" aria-label={paused ? 'Play' : 'Pause'} onClick={onTogglePause}>
          <Icon name={paused ? 'play' : 'pause'} size={18} />
        </GlassOrb>
        <div
          ref={trackRef}
          className="ogm-trailer-fs-progress"
          role="slider"
          tabIndex={0}
          aria-label="Trailer progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration || 100)}
          aria-valuenow={Math.round(currentTime)}
          aria-valuetext={`${Math.round(progress * 100)}%`}
          onPointerDown={onScrubStart}
          onPointerMove={onScrubMove}
          onPointerUp={onScrubEnd}
          onKeyDown={onScrubKeyDown}
        >
          <span className="ogm-trailer-fs-track">
            <span className="ogm-trailer-fs-fill" style={{ width: `${progress * 100}%` }} />
          </span>
        </div>
        <GlassOrb className="ogm-trailer-fs-exit" aria-label="Full screen" onClick={onClose}>
          <Icon name="fullscreenExit" size={18} />
        </GlassOrb>
      </div>
    </div>
  );
}

export function GlassTrailerFullscreen({
  video,
  label,
  rotated,
  onClose,
}: {
  video: HTMLVideoElement;
  label: string;
  rotated: boolean;
  onClose(reason: 'user' | 'back' | 'system'): void;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const videoHostRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: number; x: number; y: number; down: number; swiped: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  const [controlsVisible, setControlsVisible] = useState(false);
  const [interactionTick, setInteractionTick] = useState(0);
  const [paused, setPaused] = useState(() => video.paused);
  const [currentTime, setCurrentTime] = useState(() => video.currentTime || 0);
  const [duration, setDuration] = useState(() => (Number.isFinite(video.duration) ? video.duration : 0));
  const [dragOffset, setDragOffset] = useState(0);

  const bumpControls = () => setInteractionTick((tick) => tick + 1);

  useLayoutEffect(() => {
    const host = videoHostRef.current;
    if (host) moveVideoPreservingPlayback(video, host);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [video]);

  useEffect(() => {
    overlayRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const sync = () => {
      setPaused(video.paused);
      setCurrentTime(video.currentTime || 0);
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    };
    sync();
    const events = ['play', 'pause', 'timeupdate', 'loadedmetadata', 'durationchange', 'seeked'] as const;
    for (const name of events) video.addEventListener(name, sync);
    return () => {
      for (const name of events) video.removeEventListener(name, sync);
    };
  }, [video]);

  useEffect(() => {
    if (!controlsVisible || paused) return;
    let frame = 0;
    const step = () => {
      setCurrentTime(video.currentTime || 0);
      if (Number.isFinite(video.duration)) setDuration(video.duration);
      frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [video, controlsVisible, paused]);

  useEffect(() => {
    if (!controlsVisible || paused) return;
    const timer = window.setTimeout(() => setControlsVisible(false), AUTO_HIDE_MS);
    return () => window.clearTimeout(timer);
  }, [controlsVisible, paused, interactionTick]);

  const togglePause = () => {
    bumpControls();
    if (paused) {
      setPaused(false);
      void video.play()?.catch(() => setPaused(true));
    } else {
      video.pause();
      setPaused(true);
    }
  };

  const seekTo = (nextTime: number) => {
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
    bumpControls();
  };

  const onStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, down: 0, swiped: false };
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not have an active pointer id.
    }
  };

  const onStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    const { down, across } = swipeMetrics(event.clientX - drag.x, event.clientY - drag.y, rotated);
    if (down > SWIPE_START_PX && down > across) {
      drag.swiped = true;
      drag.down = down;
      setDragOffset(down);
    } else if (drag.swiped) {
      drag.down = Math.max(0, down);
      setDragOffset(drag.down);
    }
  };

  const onStagePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    dragRef.current = null;
    if (!drag.swiped) return;
    suppressClickRef.current = true;
    setDragOffset(0);
    if (drag.down >= SWIPE_THRESHOLD_PX) onClose('user');
  };

  const onStageClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setControlsVisible((visible) => !visible);
    bumpControls();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose('user');
      return;
    }
    if (event.key === 'Tab' && !controlsVisible) {
      setControlsVisible(true);
      bumpControls();
      return;
    }
    if ((event.key === ' ' || event.key === 'k' || event.key === 'K') && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      event.stopPropagation();
      setControlsVisible(true);
      togglePause();
    }
  };

  return createPortal(
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${label} full screen`}
      className={`ogm-trailer-fs${rotated ? ' is-rotated' : ''}`}
      data-ogm-theme="dark"
      data-rotated={rotated ? 'true' : 'false'}
      data-controls={controlsVisible ? 'visible' : 'hidden'}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div
        className="ogm-trailer-fs-stage"
        style={dragOffset > 0 ? { opacity: Math.max(0.35, 1 - dragOffset / 240) } : undefined}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={() => {
          dragRef.current = null;
          setDragOffset(0);
        }}
        onClick={onStageClick}
      >
        <div ref={videoHostRef} className="ogm-trailer-fs-video" />
        <TrailerFullscreenChrome
          visible={controlsVisible}
          paused={paused}
          rotated={rotated}
          currentTime={currentTime}
          duration={duration}
          onTogglePause={togglePause}
          onSeek={seekTo}
          onClose={() => onClose('user')}
        />
      </div>
    </div>,
    document.body,
  );
}
