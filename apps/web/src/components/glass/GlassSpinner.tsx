import type { ComponentPropsWithRef } from 'react';
import './glass-spinner.css';

/** Something here is still loading. It appears after 300 ms, so a quick load never flashes it. */
export function GlassSpinner({ label, className, ...props }: ComponentPropsWithRef<'span'> & { label: string }) {
  return (
    <span
      {...props}
      className={['ogm-spinner', className].filter(Boolean).join(' ')}
      role="status"
      aria-label={label}
    />
  );
}
