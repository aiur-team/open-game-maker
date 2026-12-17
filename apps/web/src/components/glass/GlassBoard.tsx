import type { ComponentPropsWithRef } from 'react';

import './glass-board.css';

/* A board's own pill button and text field (glass-board.css), for screens ported 1:1 inside a "g" board root. */
export function GlassBoardButton({ className, type = 'button', ...props }: ComponentPropsWithRef<'button'>) {
  return <button {...props} type={type} className={['btn', className].filter(Boolean).join(' ')} />;
}

export function GlassBoardInput({ className, ...props }: ComponentPropsWithRef<'input'>) {
  return <input {...props} className={['input', className].filter(Boolean).join(' ')} />;
}
