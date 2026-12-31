import type { ComponentPropsWithRef } from 'react';
import './pinned-nav.css';

type PinnedNavProps = ComponentPropsWithRef<'header'> & {
  /** The page's board draws its bar without the glass rim: the app's Menu orb takes the canvas's plain edge too. */
  material?: 'canvas';
};

/** Navigation floats over content; only its controls receive pointer events. */
export function GlassPinnedNav({ className, material, ...props }: PinnedNavProps) {
  const classes = ['ogm-pinned-nav', material && `ogm-nav-${material}`, className];
  return <header {...props} className={classes.filter(Boolean).join(' ')} />;
}

/** The same soft band at the bottom edge: it shows that a list goes on below it. */
export function GlassPinnedFoot({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return <div {...props} className={['ogm-pinned-nav ogm-pinned-foot', className].filter(Boolean).join(' ')} />;
}
