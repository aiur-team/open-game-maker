import type { ComponentPropsWithRef } from 'react';
import './pinned-nav.css';

/** Navigation floats over content; only its controls receive pointer events. */
export function GlassPinnedNav({ className, ...props }: ComponentPropsWithRef<'header'>) {
  return <header {...props} className={['ogm-pinned-nav', className].filter(Boolean).join(' ')} />;
}
