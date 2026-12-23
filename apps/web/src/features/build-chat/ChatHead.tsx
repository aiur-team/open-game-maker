import type { ReactNode } from 'react';

import { TicketChatHeader } from '../worker-builds/TicketChatHeader';
import { useGamePicture } from '../worker-builds/useTaskHeader';

/** A build chat's head: the task window's header with the request's cost. A place that names the chat itself needs only
    the cost. */
export function ChatHead({
  title,
  gameId,
  onBack,
  heading = true,
  children,
}: {
  title: string;
  gameId?: string;
  onBack(): void;
  heading?: boolean;
  children?: ReactNode;
}) {
  const picture = useGamePicture(heading ? gameId : undefined);
  if (!heading) return children && <div className="build-chat-edit-cost">{children}</div>;
  return (
    <TicketChatHeader title={title} {...picture} onBack={onBack}>
      {children}
    </TicketChatHeader>
  );
}
