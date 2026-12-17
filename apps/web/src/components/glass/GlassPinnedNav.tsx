import type { HTMLAttributes } from 'react';
import './pinned-nav.css';

/** Navigation floats over content; only its controls receive pointer events. */
export function GlassPinnedNav({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <header {...props} className={['ogm-pinned-nav', className].filter(Boolean).join(' ')} />;
}
