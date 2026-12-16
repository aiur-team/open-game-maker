import type { ComponentProps } from 'react';
import { Icon } from '../Icon';
import { MenuRing } from '../MenuCircle';
import { GlassOrb } from './Glass';

export function GlassMenuProgressOrb({ percent, ...props }: ComponentProps<typeof GlassOrb> & { percent?: number }) {
  return (
    <GlassOrb {...props}>
      <MenuRing percent={percent} />
      <Icon name="menu" />
    </GlassOrb>
  );
}
