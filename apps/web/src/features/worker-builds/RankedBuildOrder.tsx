import { useRef } from 'react';
import type { BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import { GlassStatus, GlassTag, GlassWorkCard, placeholderLooks } from '../../components/glass';
import { BuildOrderTotals, buildStatus, cardState, gradientTone, type ActivityBuildMedia } from './ActivityBuildOrder';
import { useArrange, type MoveStep } from './arrange-steps';
import type { RankedRows } from './ranked-order';
import './activity-build-order.css';

/** How many reasons stand at a card; the opened task says them all. */
const SHOWN = 2;

function Note({ text, href, onGo }: { text: string; href?: string; onGo?: () => void }) {
  if (!onGo) return <span className="activity-build-note">{text}</span>;
  return (
    <a
      className="activity-build-note"
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onGo();
      }}
    >
      {text}
    </a>
  );
}

/** The creator's order as Aiur's comparison returned it, with what it could not settle on each card. */
export function RankedBuildOrder({
  order,
  gameId,
  media,
  desktop,
  onMove,
  onOpen,
}: {
  order: RankedRows;
  gameId: string;
  media?: ActivityBuildMedia;
  desktop: boolean;
  onMove?: MoveStep;
  onOpen(ticket: BuildOrderTicket): void;
}) {
  const arrange = useArrange(order.document.tickets, onMove);
  const steps = useRef(new Map<string, HTMLElement | null>());
  const goTo = (id: string) => {
    const step = steps.current.get(id);
    step?.scrollIntoView({ block: 'center' });
    step?.querySelector('button')?.focus({ preventScroll: true });
  };
  const live = (ticket: BuildOrderTicket) => media?.get(`${gameId}:${ticket.number}`);
  const key = (ticket: BuildOrderTicket) => (ticket.number == null ? ticket.id : String(ticket.number));
  const looks = placeholderLooks(order.rows.map(({ ticket }) => (live(ticket)?.image ? undefined : key(ticket))));
  return (
    <div className="activity-build-order">
      {order.document.status !== 'known' && (
        <p role="status">{order.document.statusReason ?? 'Build order information may be incomplete.'}</p>
      )}
      {order.stale && (
        <div role="status">
          <GlassTag>Old copy</GlassTag>
        </div>
      )}
      <BuildOrderTotals progress={order.document.progress}>{arrange.button}</BuildOrderTotals>
      <div className="activity-build-cards" data-grips={arrange.grips}>
        {order.rows.map(({ ticket, closed, notes }, row) => {
          const work = cardState(ticket, live(ticket)?.worker);
          const { status, ...progress } = work;
          const known = buildStatus(status);
          /* Closed is all the plan knows; today's view calls that done. */
          const { tone, label } = closed && known.tone === 'done' ? { tone: 'wait' as const, label: 'Closed' } : known;
          const open = ticket.number == null ? undefined : () => onOpen(ticket);
          const more = notes.length - SHOWN;
          return (
            <div key={ticket.id} className="activity-build-step" data-grip-row>
              {arrange.grip(ticket)}
              <div className="activity-build-noted" ref={(step) => void steps.current.set(ticket.id, step)}>
                <GlassWorkCard
                  image={live(ticket)?.image}
                  fallbackKey={key(ticket)}
                  fallbackLook={looks[row]}
                  variant="build-order-wave"
                  title={ticket.title}
                  {...progress}
                  gradientTone={desktop ? undefined : gradientTone(work)}
                  status={<GlassStatus tone={tone}>{label}</GlassStatus>}
                  onSelect={open}
                />
                {notes.slice(0, SHOWN).map(({ text, on }) => (
                  <Note
                    key={on ?? text}
                    text={text}
                    href={on && `#step-${on}`}
                    onGo={on ? () => goTo(on) : undefined}
                  />
                ))}
                {more > 0 && <Note text={`and ${more} more`} href={`#step-${ticket.id}`} onGo={open} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
