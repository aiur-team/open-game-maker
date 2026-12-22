import { useEffect, useRef, useState } from 'react';
import { loadSettings } from '../../features/editor/hud/settings';
import { ctx, getVolume, node, onChange, sfxBus, status } from '../../lib/sound/context';
import { load } from '../../lib/sound/music';

const STRIKE_ANIMATION = 'game-loading-forge-strike';
const STRIKE_AUDIO = '/coming-soon/hammer-anvil-strike.mp3';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

type ActiveStrike = { source: AudioBufferSourceNode; gain: GainNode };

/** Play the strike when its CSS animation reaches impact, using the existing app sound graph. */
export function CreationForge() {
  const settings = useRef(loadSettings());
  const [reducedMotion, setReducedMotion] = useState(settings.current.reduceMotion);
  const buffer = useRef<AudioBuffer | null>(null);
  const active = useRef<ActiveStrike | null>(null);

  function stop() {
    const strike = active.current;
    if (!strike) return;
    active.current = null;
    strike.source.onended = null;
    strike.source.stop();
    strike.source.disconnect();
    strike.gain.disconnect();
  }

  useEffect(() => {
    let mounted = true;
    const media = window.matchMedia?.(REDUCED_MOTION);
    function syncSettings(event?: Event) {
      settings.current =
        event?.type === 'ogm:player-settings'
          ? (event as CustomEvent<ReturnType<typeof loadSettings>>).detail
          : loadSettings();
      const reduce = settings.current.reduceMotion || Boolean(media?.matches);
      setReducedMotion(reduce);
      if (reduce || settings.current.mute || settings.current.volume === 0) stop();
    }
    function onVisibility() {
      if (document.hidden) stop();
    }
    const unsubscribe = onChange((sound) => {
      if (sound !== 'on' || getVolume() === 0) stop();
    });
    syncSettings();
    window.addEventListener('ogm:player-settings', syncSettings);
    window.addEventListener('storage', syncSettings);
    media?.addEventListener?.('change', syncSettings);
    document.addEventListener('visibilitychange', onVisibility);
    void load('sfx', new URL(STRIKE_AUDIO, location.href).href).then((decoded) => {
      if (mounted) buffer.current = decoded;
    });
    return () => {
      mounted = false;
      buffer.current = null;
      window.removeEventListener('ogm:player-settings', syncSettings);
      window.removeEventListener('storage', syncSettings);
      media?.removeEventListener?.('change', syncSettings);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      stop();
    };
  }, []);

  function strike() {
    if (
      !buffer.current ||
      active.current ||
      status() !== 'on' ||
      getVolume() === 0 ||
      document.hidden ||
      reducedMotion ||
      settings.current.reduceMotion ||
      settings.current.mute ||
      settings.current.volume === 0 ||
      window.matchMedia?.(REDUCED_MOTION).matches
    )
      return;
    const source = ctx.createBufferSource();
    const gain = node(sfxBus, 0.5);
    source.buffer = buffer.current;
    source.connect(gain);
    active.current = { source, gain };
    source.onended = () => {
      active.current = null;
      source.disconnect();
      gain.disconnect();
    };
    source.start();
  }

  return (
    <span
      className="game-loading-forge"
      aria-hidden="true"
      data-reduced-motion={reducedMotion || undefined}
      onAnimationIteration={(event) => {
        if (event.animationName === STRIKE_ANIMATION) strike();
      }}
    />
  );
}
