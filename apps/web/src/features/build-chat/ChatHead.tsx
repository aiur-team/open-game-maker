import type { ReactNode } from 'react';

import { GlassButton, GlassPinnedNav } from '../../components/glass';

/** A build chat's pinned head: Back, the title, then any actions and cost pills. A window that names the chat itself
    needs only the pills. */
export function ChatHead({
  title,
  onBack,
  actions,
  costPills,
  heading = true,
}: {
  title: string;
  onBack(): void;
  actions?: ReactNode;
  costPills?: ReactNode;
  heading?: boolean;
}) {
  if (!heading) return costPills && <div className="build-chat-edit-cost">{costPills}</div>;
  return (
    <GlassPinnedNav className="build-chat-chat-head">
      <GlassButton className="build-chat-back" size="sm" onClick={onBack}>
        Back
      </GlassButton>
      <h3>{title}</h3>
      {actions}
      {costPills}
    </GlassPinnedNav>
  );
}
