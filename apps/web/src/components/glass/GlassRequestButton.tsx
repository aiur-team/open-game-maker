import type { ComponentProps } from 'react';

import { Icon } from '../Icon';
import { GlassButton } from './Glass';
import './request-button.css';

type RequestButtonProps = Omit<
  ComponentProps<typeof GlassButton>,
  'tone' | 'size' | 'accent' | 'rim' | 'shape' | 'material' | 'children' | 'aria-label'
> & {
  count: number;
  /** What waits, in words, for a screen reader: "3 reviews waiting for Blobs". */
  label: string;
};

/**
 * Requests that wait for the viewer: the orange pill with the request icon and their number, over a drifting light
 * (GamesOpenRequest.dc.html; Kevin 2026-12-22). `className` styles the box that holds the pill and its light.
 */
export function GlassRequestButton({ count, label, className, ...props }: RequestButtonProps) {
  return (
    <span className={['ogm-request', className].filter(Boolean).join(' ')}>
      <i className="ogm-request-light" aria-hidden="true" />
      <GlassButton {...props} tone="warn" size="lg" aria-label={label}>
        <Icon name="request" />
        <span className="ogm-request-count">{count}</span>
      </GlassButton>
    </span>
  );
}
