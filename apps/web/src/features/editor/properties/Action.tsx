import type { ReactNode } from 'react';

import { PanelButton } from '../settings/ButtonRow';
import { EditorIcon } from '../shell';

/** What is done to placed things, by its sign and its word. */
export function Action({
  icon,
  children,
  ...props
}: { icon: 'duplicate' | 'lock' | 'unlock' | 'trash'; children: ReactNode } & Pick<
  Parameters<typeof PanelButton>[0],
  'aria-pressed' | 'disabled' | 'onClick'
>) {
  return (
    <PanelButton tone="ghost" {...props}>
      <EditorIcon name={icon} size={16} />
      {children}
    </PanelButton>
  );
}
