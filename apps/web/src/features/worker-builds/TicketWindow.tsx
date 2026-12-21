import { useEffect, useState } from 'react';

import { GlassTicketWindowHeader, GlassTicketWindowSide, type GlassTicketTone } from '../../components/glass';
import { workPlaceholder } from '../energy/ResourceRows';
import '../energy/resources-board.css';
import { buildStatus } from './ActivityBuildOrder';
import type { ConversationTarget } from './review-conversation-target';
import { TicketChatHeader } from './TicketChatHeader';
import { TICKET_STATUS } from './TicketDetail';
import { ticketLinkPath } from './ticket-link';
import { useBuildOrder } from './useBuildOrder';
import type { useTicketChatHeader } from './useTicketChatHeader';
import { workflowPhases } from './WorkflowProgress';

type Header = ReturnType<typeof useTicketChatHeader>;
const TONE: Record<string, GlassTicketTone> = {
  working: 'work',
  rework: 'work',
  waiting_on_creator: 'you',
  blocked: 'fail',
  error: 'fail',
  done: 'done',
};
const web = (url: string | null | undefined) => (url && /^https?:\/\//iu.test(url) ? url : undefined);

/** The ticket and its neighbours in the game's build order. */
function useTicketOrder(gameId: string, ticket: string, creatorId: string | undefined) {
  // ponytail: reads the first build order only; a ticket in a later one shows no wave, estimate or neighbours.
  const { document: order } = useBuildOrder(gameId, creatorId, undefined);
  return { order, item: order?.tickets.find(({ number }) => String(number) === ticket) };
}

function TicketWindowHeader({
  gameId,
  ticket,
  title,
  titleId,
  creatorId,
  header,
  image,
  onClose,
  closeLabel,
}: {
  gameId: string;
  ticket: string;
  title: string;
  titleId: string;
  creatorId?: string;
  header: Header;
  image?: string;
  onClose(): void;
  closeLabel?: string;
}) {
  const { item } = useTicketOrder(gameId, ticket, creatorId);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const { status, pr } = header.detail ?? {};
  const pullUrl = web(pr?.url);
  return (
    <GlassTicketWindowHeader
      titleId={titleId}
      ticket={ticket}
      title={title}
      image={image}
      status={status ? { tone: TONE[status] ?? 'wait', label: TICKET_STATUS[status] ?? status } : undefined}
      percent={header.percent}
      facts={[
        ...(item?.wave == null ? [] : [`Wave ${item.wave}`]),
        ...(item?.estimate_hours == null ? [] : [`~${item.estimate_hours} h`]),
      ]}
      issueUrl={web(header.issueUrl)}
      pull={pr && pullUrl ? { number: pr.number, url: pullUrl } : undefined}
      copied={copied}
      onCopy={() =>
        void navigator.clipboard
          .writeText(new URL(ticketLinkPath(gameId, ticket), location.origin).href)
          .then(() => setCopied(true))
          .catch(() => {})
      }
      onClose={onClose}
      closeLabel={closeLabel}
    />
  );
}

/** The ticket's header: the approved window's on desktop, the chat's everywhere else. */
export function TicketHeading({
  ticket,
  titleId,
  creatorId,
  header,
  image,
  desktop,
  onClose,
  closeLabel,
}: {
  ticket: ConversationTarget;
  titleId: string;
  creatorId?: string;
  header: Header;
  image?: string;
  desktop: boolean;
  onClose(): void;
  closeLabel?: string;
}) {
  const shared = { title: ticket.title, titleId, image };
  if (desktop && !('source' in ticket))
    return (
      <TicketWindowHeader
        {...shared}
        gameId={ticket.gameId}
        ticket={ticket.ticket}
        creatorId={creatorId}
        header={header}
        onClose={onClose}
        closeLabel={closeLabel}
      />
    );
  return (
    <TicketChatHeader
      {...shared}
      percent={header.percent}
      conversationUrl={'source' in ticket ? undefined : `/g/${encodeURIComponent(ticket.gameId)}?mode=edit`}
      issueUrl={header.issueUrl}
      onBack={onClose}
      backLabel={closeLabel}
    />
  );
}

export function TicketWindowSide({
  gameId,
  ticket,
  creatorId,
  header,
}: {
  gameId: string;
  ticket: string;
  creatorId?: string;
  header: Header;
}) {
  const { order, item } = useTicketOrder(gameId, ticket, creatorId);
  const depends = item ? (order?.edges.filter(({ kind }) => kind === 'depends_on') ?? []) : [];
  const links = (ids: string[]) =>
    [...new Set(ids)].flatMap((id) => {
      const other = order?.byId.get(id);
      return other
        ? [
            {
              id,
              title: other.title,
              href: other.number == null ? undefined : ticketLinkPath(gameId, String(other.number)),
              placeholder: workPlaceholder(id),
              status: buildStatus(other.status),
            },
          ]
        : [];
    });
  return (
    <GlassTicketWindowSide
      percent={header.percent}
      phases={workflowPhases(header.stages ?? [])}
      links={[
        { name: 'Waits on', tickets: links(depends.filter(({ from }) => from === item?.id).map(({ to }) => to)) },
        { name: 'Unblocks', tickets: links(depends.filter(({ to }) => to === item?.id).map(({ from }) => from)) },
      ]}
    />
  );
}
