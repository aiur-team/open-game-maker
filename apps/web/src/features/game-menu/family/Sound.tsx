import { useEffect, useRef, type ReactNode } from 'react';

import { GlassButton, GlassRow, GlassSlider } from '../../../components/glass';
import { Icon } from '../../../components/Icon';

export type SoundSlider = { label: string; icon: string; value: number; onChange(value: number): void };

/** Sound opens downward inside the same panel: full-width sliders, then Mute (and Haptics where the game has them). */
export function SoundBlock({
  open,
  sliders,
  muted,
  onMute,
  haptics,
  onHaptics,
  extraToggle,
}: {
  open: boolean;
  sliders: readonly SoundSlider[];
  muted: boolean;
  onMute(muted: boolean): void;
  haptics?: boolean;
  onHaptics?(on: boolean): void;
  extraToggle?: ReactNode;
}) {
  const block = useRef<HTMLDivElement>(null);
  // On a short screen the sliders open below the fold: bring them into view once they have their height.
  const reveal = () => {
    if (open) block.current?.scrollIntoView?.({ block: 'nearest' });
  };
  useEffect(() => {
    // Reduced motion has no transition to wait for.
    if (!open) return;
    const frame = requestAnimationFrame(() => block.current?.scrollIntoView?.({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [open]);
  return (
    <div ref={block} className={`mf-sound${open ? ' is-on' : ''}`} inert={!open} onTransitionEnd={reveal}>
      {open ? (
        <div>
          {sliders.map((slider) => {
            const value = muted ? 0 : Math.round(slider.value * 100);
            return (
              <GlassRow key={slider.label} className="mf-vol">
                <Icon name={slider.icon} />
                <GlassSlider
                  min={0}
                  max={100}
                  aria-label={slider.label}
                  value={value}
                  onChange={(event) => {
                    const next = Number(event.target.value) / 100;
                    slider.onChange(next);
                    if (muted && next > 0) onMute(false);
                  }}
                />
              </GlassRow>
            );
          })}
          <div className="mf-toggles">
            <GlassButton tone={muted ? 'glass' : 'ghost'} aria-pressed={muted} onClick={() => onMute(!muted)}>
              <Icon name="volumeOff" />
              Mute
            </GlassButton>
            {onHaptics ? (
              <GlassButton
                tone={haptics ? 'glass' : 'ghost'}
                aria-pressed={haptics}
                onClick={() => onHaptics(!haptics)}
              >
                <Icon name="haptics" />
                Haptics
              </GlassButton>
            ) : null}
            {extraToggle}
          </div>
        </div>
      ) : null}
    </div>
  );
}
