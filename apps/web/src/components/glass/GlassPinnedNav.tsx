import type { ComponentPropsWithRef } from 'react';
import './pinned-nav.css';

/** Navigation floats over content; only its controls receive pointer events. */
export function GlassPinnedNav({ className, ...props }: ComponentPropsWithRef<'header'>) {
  return <header {...props} className={['ogm-pinned-nav', className].filter(Boolean).join(' ')} />;
}

/** The same soft band at the bottom edge: it shows that a list goes on below it. */
export function GlassPinnedFoot({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return <div {...props} className={['ogm-pinned-nav ogm-pinned-foot', className].filter(Boolean).join(' ')} />;
}
