import type { ReactNode } from 'react';

import { GlassButton, GlassPinnedNav } from '../../components/glass';

/** A build chat's pinned head: Back, the title, then any cost pills. */
export function ChatHead({ title, onBack, costPills }: { title: string; onBack(): void; costPills?: ReactNode }) {
  return (
    <GlassPinnedNav className="build-chat-chat-head">
      <GlassButton className="build-chat-back" size="sm" onClick={onBack}>
        Back
      </GlassButton>
      <h3>{title}</h3>
      {costPills}
    </GlassPinnedNav>
  );
}
