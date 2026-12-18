import type { ComponentPropsWithRef } from 'react';
import './board-shell.css';

/** The Ng* boards' glass button (catalogue.css `.gb`): `round` is the 44px orb, `acc` the blue Next. Use inside `.cat`. */
export function GlassBoardButton({
  variant,
  className,
  type = 'button',
  ...props
}: ComponentPropsWithRef<'button'> & { variant?: 'round' | 'acc' }) {
  return <button type={type} className={['gb', variant, className].filter(Boolean).join(' ')} {...props} />;
}

/** The Ng* boards' step dots (catalogue.css `.dots`): done, then the current `on` pill, then the rest. */
export function GlassBoardDots({ step, total, className }: { step: number; total: number; className?: string }) {
  return (
    <div className={['dots', className].filter(Boolean).join(' ')} role="img" aria-label={`Step ${step} of ${total}`}>
      {Array.from({ length: total }, (_, index) => (
        <i key={index} className={index + 1 < step ? 'done' : index + 1 === step ? 'on' : ''} />
      ))}
    </div>
  );
}
