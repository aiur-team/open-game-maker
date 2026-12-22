import type { ReactNode } from 'react';

import { TicketChatHeader } from '../worker-builds/TicketChatHeader';

/** A build chat's head: the task window's header with any cost pills. A place that names the chat itself needs only
    the pills. */
export function ChatHead({
  title,
  onBack,
  costPills,
  heading = true,
}: {
  title: string;
  onBack(): void;
  costPills?: ReactNode;
  heading?: boolean;
}) {
  if (!heading) return costPills && <div className="build-chat-edit-cost">{costPills}</div>;
  return (
    <TicketChatHeader title={title} onBack={onBack}>
      {costPills}
    </TicketChatHeader>
  );
}
