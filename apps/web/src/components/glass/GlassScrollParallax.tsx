import { useRef, type HTMLAttributes } from 'react';
import { useScrollParallax } from './scroll-parallax';
import './scroll-parallax.css';

/** Opt-in motion for a card and its separately marked art, measured against the viewport. */
export function GlassScrollParallax({
  enabled = true,
  ...props
}: HTMLAttributes<HTMLDivElement> & { enabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollParallax(ref, enabled);
  return <div {...props} ref={ref} data-scroll-parallax={enabled ? '' : undefined} />;
}
