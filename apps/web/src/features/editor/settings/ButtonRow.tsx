import type { ComponentProps, ReactNode } from 'react';

import { GlassButton } from '../../../components/glass';
import { goAcross } from './keys';

/** The boards' small button under a list of settings. */
export function PanelButton(props: Omit<ComponentProps<typeof GlassButton>, 'material' | 'size'>) {
  return <GlassButton material="canvas" size="sm" {...props} />;
}

/** Buttons side by side, all as wide as each other. */
export function ButtonRow({ children }: { children: ReactNode }) {
  return (
    <div className="two" onKeyDown={goAcross}>
      {children}
    </div>
  );
}
