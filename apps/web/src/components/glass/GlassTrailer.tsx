import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { GlassOrb } from './Glass';
import { GlassSpinner } from './GlassSpinner';
import { GlassTrailerFullscreen } from './GlassTrailerFullscreen';
import {
  clearFullscreenHistoryMarker,
  hasFullscreenHistory,
  moveVideoPreservingPlayback,
  popFullscreenHistory,
  pushFullscreenHistory,
  registerFullscreenTrailer,
  shouldRotateFullscreen,
  viewportOrientation,
  type ViewportOrientation,
} from './trailer-fullscreen';
import './glass-trailer.css';

export type GlassTrailerProps = {
  /** Accessible label for the trailer video. */
  label: string;
  /** An existing video element to adopt so playback and audio continue without restarting. */
  video?: HTMLVideoElement | null;
  /** Video URL when GlassTrailer manages its own video element. */
  src?: string;
  crossOrigin?: 'anonymous' | 'use-credentials';
  poster?: string;
  autoPlay?: boolean;
  loop?: boolean;
  muted?: boolean;
  controls?: boolean;
  preload?: 'none' | 'metadata' | 'auto';
  /** Class placed on the element that directly hosts the video node. */
  hostClassName?: string;
  className?: string;
  /** Hide the inline full-screen button (for example during an exit transition). */
  hideFullscreenButton?: boolean;
  /** The video is still loading: a spinner stands beside the full-screen button. */
  loading?: boolean;
  /** Runs inside the user click gesture before opening full screen. */
  onBeforeFullscreen?: (video: HTMLVideoElement) => void;
};

export function GlassTrailer({
  label,
  video: externalVideo,
  src,
  crossOrigin,
  poster,
  autoPlay = false,
  loop = true,
  muted = false,
  controls = false,
  preload = 'auto',
  hostClassName,
  className,
  hideFullscreenButton = false,
  loading = false,
  onBeforeFullscreen,
}: GlassTrailerProps) {
  const [ownedVideo] = useState<HTMLVideoElement | null>(() =>
    externalVideo !== undefined || typeof document === 'undefined' ? null : document.createElement('video'),
  );
  const video = externalVideo !== undefined ? externalVideo : src ? ownedVideo : null;

  const inlineHostRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(false);
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const historyIdRef = useRef<number | null>(null);
  const openedOrientationRef = useRef<ViewportOrientation>('landscape');
  const wasPlayingBeforeOpenRef = useRef(false);
  const savedControlsRef = useRef(false);
  const refocusTriggerRef = useRef(false);

  const [open, setOpen] = useState(false);
  const [rotated, setRotated] = useState(false);

  const closeFullscreen = useCallback((reason: 'user' | 'back' | 'system' | 'unmount') => {
    if (!openRef.current) return;
    openRef.current = false;
    setOpen(false);

    const historyId = historyIdRef.current;
    historyIdRef.current = null;
    if (historyId !== null) {
      if (reason === 'unmount') clearFullscreenHistoryMarker(historyId);
      else if (reason !== 'back') popFullscreenHistory(historyId);
    }

    const activeVideo = activeVideoRef.current;
    activeVideoRef.current = null;
    if (activeVideo) {
      activeVideo.controls = savedControlsRef.current;
      if (inlineHostRef.current?.isConnected) {
        moveVideoPreservingPlayback(activeVideo, inlineHostRef.current, wasPlayingBeforeOpenRef.current);
      }
    }

    if (reason === 'user' || reason === 'back') refocusTriggerRef.current = true;
  }, []);

  const openFullscreen = () => {
    if (!video || openRef.current) return;
    onBeforeFullscreen?.(video);
    wasPlayingBeforeOpenRef.current = !video.paused;
    savedControlsRef.current = video.controls;
    video.controls = false;
    activeVideoRef.current = video;
    openedOrientationRef.current = viewportOrientation();
    setRotated(shouldRotateFullscreen(video));
    historyIdRef.current = pushFullscreenHistory();
    openRef.current = true;
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (externalVideo !== undefined || !video || !src) return;
    video.setAttribute('aria-label', label);
    video.playsInline = true;
    video.loop = loop;
    video.autoplay = autoPlay;
    video.muted = muted;
    video.preload = preload;
    if (crossOrigin) video.crossOrigin = crossOrigin;
    else video.removeAttribute('crossorigin');
    if (poster) video.setAttribute('poster', poster);
    else video.removeAttribute('poster');
    if (video.getAttribute('src') !== src) video.setAttribute('src', src);
    if (!open) video.controls = controls;
  }, [externalVideo, video, src, label, loop, autoPlay, muted, preload, crossOrigin, poster, controls, open]);

  useEffect(() => {
    if (externalVideo !== undefined || !video || !src || !autoPlay) return;
    if (video.paused) void video.play()?.catch(() => undefined);
  }, [externalVideo, video, src, autoPlay]);

  useEffect(() => {
    if (!ownedVideo) return;
    return () => {
      ownedVideo.pause();
      ownedVideo.remove();
    };
  }, [ownedVideo]);

  useLayoutEffect(() => {
    if (open) return;
    if (video && inlineHostRef.current && video.parentElement !== inlineHostRef.current) {
      inlineHostRef.current.replaceChildren(video);
    }
    if (refocusTriggerRef.current) {
      refocusTriggerRef.current = false;
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [video, open]);

  useEffect(() => {
    if (openRef.current && activeVideoRef.current && activeVideoRef.current !== video) {
      closeFullscreen('system');
    }
  }, [video, src, closeFullscreen]);

  useEffect(() => () => closeFullscreen('unmount'), [closeFullscreen]);

  useEffect(() => {
    if (!open || !video) return;
    const unregister = registerFullscreenTrailer(() => closeFullscreen('system'));
    const onPopState = () => {
      if (historyIdRef.current !== null && !hasFullscreenHistory(historyIdRef.current)) {
        closeFullscreen('back');
      }
    };
    const onTurn = () => closeFullscreen('system');
    const onResize = () => {
      if (viewportOrientation() !== openedOrientationRef.current) closeFullscreen('system');
    };
    const onVisibilityChange = () => {
      if (document.hidden || document.visibilityState === 'hidden') closeFullscreen('system');
    };
    const onPageHide = () => closeFullscreen('system');
    const onMetadata = () => setRotated(shouldRotateFullscreen(video));

    window.addEventListener('popstate', onPopState);
    window.addEventListener('orientationchange', onTurn);
    window.addEventListener('resize', onResize);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    video.addEventListener('loadedmetadata', onMetadata);
    const orientation = window.screen?.orientation;
    orientation?.addEventListener?.('change', onTurn);
    return () => {
      unregister();
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('orientationchange', onTurn);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      video.removeEventListener('loadedmetadata', onMetadata);
      orientation?.removeEventListener?.('change', onTurn);
    };
  }, [open, video, closeFullscreen]);

  const wrapperClass = className ? `ogm-trailer ${className}` : 'ogm-trailer';
  const innerHostClass = hostClassName ? `ogm-trailer-host ${hostClassName}` : 'ogm-trailer-host';

  return (
    <span className={wrapperClass}>
      <span ref={inlineHostRef} className={innerHostClass} />
      {video && !open && !hideFullscreenButton && (
        <GlassOrb ref={triggerRef} className="ogm-trailer-fs-trigger" aria-label="Full screen" onClick={openFullscreen}>
          <Icon name="fullscreen" size={18} />
        </GlassOrb>
      )}
      {loading && !open && <GlassSpinner className="ogm-trailer-loading" label="Loading trailer" />}
      {open && video && (
        <GlassTrailerFullscreen video={video} label={label} rotated={rotated} onClose={closeFullscreen} />
      )}
    </span>
  );
}
