import type { ComponentProps } from 'react';

import { Icon } from '../Icon';
import { GlassButton, GlassOrb } from './Glass';

type EditButtonProps = Omit<
  ComponentProps<typeof GlassButton>,
  'tone' | 'size' | 'accent' | 'rim' | 'shape' | 'material'
> & {
  size?: ComponentProps<typeof GlassOrb>['size'];
  /** The opened game's gold glass pill (GamesOpen.dc.html), as wide as Play beside it. */
  wide?: boolean;
};

/** Every Edit action in the app: yellow with the pencil (Kevin, 2026-12-18), a circle or, with `wide`, a pill. */
export function GlassEditButton({ children, wide, size, ...props }: EditButtonProps) {
  const label = props['aria-label'] ?? 'Edit';
  if (wide)
    return (
      <GlassButton {...props} tone="glassy" accent="create" rim="tone" size="lg" aria-label={label}>
        {children}
        <Icon name="edit" />
      </GlassButton>
    );
  return (
    <GlassOrb {...props} size={size} tone="create" aria-label={label}>
      {children}
      <Icon name="edit" />
    </GlassOrb>
  );
}
