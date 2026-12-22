import type { ReactNode } from 'react';

import { TicketChatHeader } from '../worker-builds/TicketChatHeader';
import { useGamePicture } from '../worker-builds/useTaskHeader';

/** A build chat's head: the task window's header with any cost pills. A place that names the chat itself needs only
    the pills. */
export function ChatHead({
  title,
  gameId,
  onBack,
  costPills,
  heading = true,
}: {
  title: string;
  gameId?: string;
  onBack(): void;
  costPills?: ReactNode;
  heading?: boolean;
}) {
  const picture = useGamePicture(heading ? gameId : undefined);
  if (!heading) return costPills && <div className="build-chat-edit-cost">{costPills}</div>;
  return (
    <TicketChatHeader title={title} {...picture} onBack={onBack}>
      {costPills}
    </TicketChatHeader>
  );
}
