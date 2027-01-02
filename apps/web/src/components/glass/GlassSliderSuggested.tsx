import { useLayoutEffect, useRef, type RefObject } from 'react';
import './glass-suggested.css';

/** Half of the knob, whose middle never reaches the ends of the track. */
const KNOB = 12;

/** A mark where a slider's knob would stand with the value the chat suggests. It follows the track's own width. */
export function GlassSliderSuggested({
  slider,
  at,
  label,
}: {
  slider: RefObject<HTMLInputElement | null>;
  /** From 0 to 1. */
  at: number;
  label: string;
}) {
  const mark = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const track = slider.current;
    if (!track) return;
    const place = () => {
      const left = track.offsetLeft + KNOB + at * (track.offsetWidth - 2 * KNOB);
      mark.current?.style.setProperty('left', `${left}px`);
    };
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const resized = new ResizeObserver(place);
    resized.observe(track);
    return () => resized.disconnect();
  }, [slider, at]);
  return (
    <i ref={mark} className="ogm-slider-suggested" role="img" aria-label={`Suggested: ${label}`} data-value={label} />
  );
}
