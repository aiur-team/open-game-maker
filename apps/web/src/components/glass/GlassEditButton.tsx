import type { ComponentProps } from 'react';

import { Icon } from '../Icon';
import { GlassOrb } from './Glass';

type EditButtonProps = Omit<ComponentProps<typeof GlassOrb>, 'aria-label' | 'tone'> & { 'aria-label'?: string };

/** Every Edit action in the app: a circle in the create yellow with the pencil (Kevin, 2026-12-18). */
export function GlassEditButton({ children, ...props }: EditButtonProps) {
  return (
    <GlassOrb {...props} tone="create" aria-label={props['aria-label'] ?? 'Edit'}>
      {children}
      <Icon name="edit" />
    </GlassOrb>
  );
}
