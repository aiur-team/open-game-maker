import type { BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import { GlassStatus, GlassTag, GlassWorkCard, placeholderLooks } from '../../components/glass';
import { buildStatus, cardState, type ActivityBuildMedia } from './ActivityBuildOrder';
import type { RankedRows } from './ranked-order';
import './activity-build-order.css';

/** The creator's order as Aiur's comparison returned it, with what it could not settle on each card. */
export function RankedBuildOrder({
  order,
  gameId,
  media,
  onOpen,
}: {
  order: RankedRows;
  gameId: string;
  media?: ActivityBuildMedia;
  onOpen(ticket: BuildOrderTicket): void;
}) {
  const live = (ticket: BuildOrderTicket) => media?.get(`${gameId}:${ticket.number}`);
  const key = (ticket: BuildOrderTicket) => (ticket.number == null ? ticket.id : String(ticket.number));
  const looks = placeholderLooks(order.rows.map(({ ticket }) => (live(ticket)?.image ? undefined : key(ticket))));
  return (
    <div className="activity-build-order">
      {order.document.status !== 'known' && (
        <p role="status">{order.document.statusReason ?? 'Build order information may be incomplete.'}</p>
      )}
      {order.notices.length > 0 && (
        <div className="activity-build-notices" role="status">
          {order.notices.map((notice) => (
            <GlassTag key={notice}>{notice}</GlassTag>
          ))}
        </div>
      )}
      <div className="activity-build-cards">
        {order.rows.map(({ ticket, closed, notices }, row) => {
          const { status, ...progress } = cardState(ticket, live(ticket)?.worker);
          const known = buildStatus(status);
          /* Closed is all the plan knows; today's view calls that done. */
          const { tone, label } = closed && known.tone === 'done' ? { tone: 'wait' as const, label: 'Closed' } : known;
          return (
            <div key={ticket.id} className="activity-build-noted">
              <GlassWorkCard
                image={live(ticket)?.image}
                fallbackKey={key(ticket)}
                fallbackLook={looks[row]}
                variant="build-order-wave"
                title={ticket.title}
                {...progress}
                status={<GlassStatus tone={tone}>{label}</GlassStatus>}
                onSelect={ticket.number == null ? undefined : () => onOpen(ticket)}
              />
              {notices.map((notice) => (
                <GlassTag key={notice} size="sm">
                  {notice}
                </GlassTag>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
