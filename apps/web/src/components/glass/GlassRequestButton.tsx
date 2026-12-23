import type { ComponentProps } from 'react';

import { Icon } from '../Icon';
import { GlassButton } from './Glass';
import './request-button.css';

type RequestButtonProps = Omit<
  ComponentProps<typeof GlassButton>,
  'tone' | 'size' | 'accent' | 'rim' | 'shape' | 'material' | 'children' | 'aria-label'
> & {
  /** What waits, in words, for a screen reader: "3 reviews waiting for Blobs". */
  label: string;
};

/**
 * Requests that wait for the viewer: the orange pill with the warning triangle, over a drifting light
 * (GamesOpenRequest.dc.html; Kevin 2026-12-22). Their number stands on the menu button only. `className` styles the box that holds the pill and its light.
 */
export function GlassRequestButton({ label, className, ...props }: RequestButtonProps) {
  return (
    <span className={['ogm-request', className].filter(Boolean).join(' ')}>
      <i className="ogm-request-light" aria-hidden="true" />
      <GlassButton {...props} tone="warn" size="lg" aria-label={label}>
        <Icon name="request" />
      </GlassButton>
    </span>
  );
}
