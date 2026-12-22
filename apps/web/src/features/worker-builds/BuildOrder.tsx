import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { renderReview, STYLES, type BuildOrderDocument } from '../../../vendor/aiur-build-order/src/index.js';
import { GlassButton, GlassOrb, GlassPane, GlassProgress, GlassSelect } from '../../components/glass';
import { useBuildOrder } from './useBuildOrder';
import { BuildOrderConnections } from './BuildOrderConnections';
import { ActivityBuildOrder, type ActivityBuildMedia } from './ActivityBuildOrder';
import { TicketConversation, type ConversationTarget } from './TicketConversation';
import { GamePlannedTasks, PlannedTasks, type Planned } from './PlannedTasks';
import './build-order.css';
import { Icon } from '../../components/Icon';

export function BuildOrder({
  gameId,
  planned,
  creatorId,
  onBack,
  onClose,
  presentation,
  activityMedia,
  activityDesktop = false,
  onActivityTicket,
}: {
  gameId: string;
  /** The tasks that wait, for a game without a build order; where no page gives them, the view reads them itself. */
  planned?: Planned;
  creatorId?: string;
  onBack?: () => void;
  onClose?: () => void;
  presentation?: 'activity';
  activityMedia?: ActivityBuildMedia;
  activityDesktop?: boolean;
  onActivityTicket?: (gameId: string, ticket: string, title: string, order: BuildOrderDocument) => void;
}) {
  const [selected, setSelected] = useState<string>();
  const { available, feature, document: parsedOrder, loading, error } = useBuildOrder(gameId, creatorId, selected);
  const [conversation, setConversation] = useState<ConversationTarget>();
  const [detail, setDetail] = useState<ConversationTarget>();
  const sectionRef = useRef<HTMLElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const focusedTicket = useRef<string | null>(null);
  useEffect(() => {
    const viewport = window.matchMedia?.('(min-width: 900px)');
    const onChange = (event: MediaQueryListEvent) => {
      if (!event.matches) setDetail(undefined);
    };
    viewport?.addEventListener?.('change', onChange);
    return () => viewport?.removeEventListener?.('change', onChange);
  }, []);
  let markup: string | undefined;
  if (parsedOrder && presentation !== 'activity') {
    // Replace upstream URLs with local, intercepted links to the app's chat.
    const document: BuildOrderDocument = {
      ...parsedOrder,
      tickets: parsedOrder.tickets.map((ticket) => ({
        ...ticket,
        url: ticket.number == null ? null : `#ticket-${ticket.number}`,
      })),
    };
    markup = renderReview(document, { compact: true, selectedTicket: detail?.ticket });
  }
  const detailTicket = parsedOrder?.tickets.find((ticket) => String(ticket.number) === detail?.ticket);
  const detailProgress = parsedOrder?.progress.status === 'known' ? detailTicket?.progress_percent : null;
  const related = (direction: 'after' | 'unblocks') =>
    detailTicket?.edges
      .filter((edge) => edge.kind === 'depends_on' && (direction === 'after' ? edge.from : edge.to) === detailTicket.id)
      .map((edge) => parsedOrder?.byId.get(direction === 'after' ? edge.to : edge.from))
      .filter((ticket) => ticket !== undefined) ?? [];
  useLayoutEffect(() => {
    if (focusedTicket.current && document.activeElement === document.body) {
      const link = [...(mapRef.current?.querySelectorAll<HTMLAnchorElement>('a[href^="#ticket-"]') ?? [])].find(
        (item) => item.getAttribute('href') === focusedTicket.current,
      );
      if (markup && link) link.focus();
      else {
        focusedTicket.current = null;
        const back = sectionRef.current?.querySelector<HTMLButtonElement>('button[aria-label="Back to activity"]');
        (back ?? sectionRef.current)?.focus();
      }
    }
  }, [markup]);
  if (!creatorId) return null;
  return (
    <section className="build-order" aria-label="Build order" ref={sectionRef} tabIndex={onBack ? undefined : -1}>
      <style>{STYLES}</style>
      {(onBack || onClose) && (
        <header className="build-order-header">
          {onBack && (
            <GlassOrb size="sm" aria-label="Back to activity" onClick={onBack}>
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </GlassOrb>
          )}
          <h2>
            <span className="build-order-title-phone">Build order</span>
            <span className="build-order-title-desktop">
              {parsedOrder?.root?.title ?? parsedOrder?.title ?? 'Build order'}
            </span>
          </h2>
          {onClose && (
            <GlassOrb size="sm" aria-label="Close activity" onClick={onClose}>
              <Icon name="close" />
            </GlassOrb>
          )}
        </header>
      )}
      {loading && <p>Loading…</p>}
      {error && <p role="alert">Build order unavailable.</p>}
      {!loading &&
        !error &&
        available.length === 0 &&
        (planned ? <PlannedTasks {...planned} /> : <GamePlannedTasks gameId={gameId} creatorId={creatorId} />)}
      {available.length > 1 && (
        <GlassSelect aria-label="Build order" value={feature} onChange={(event) => setSelected(event.target.value)}>
          {available.map((key) => (
            <option key={key} value={key}>
              {key}
            </option>
          ))}
        </GlassSelect>
      )}
      {presentation === 'activity' && parsedOrder && (
        <ActivityBuildOrder
          gameId={gameId}
          order={parsedOrder}
          media={activityMedia}
          desktop={activityDesktop}
          onOpen={(ticket) => {
            if (ticket.number == null) return;
            if (onActivityTicket) onActivityTicket(gameId, String(ticket.number), ticket.title, parsedOrder);
            else setConversation({ gameId, ticket: String(ticket.number), title: ticket.title });
          }}
        />
      )}
      {presentation !== 'activity' && (
        <div
          className="build-order-content"
          onClick={(event) => {
            const link = (event.target as Element).closest('a[href^="#ticket-"]');
            const number = link?.getAttribute('href')?.match(/^#ticket-([1-9][0-9]*)$/u)?.[1];
            const ticket = parsedOrder?.tickets.find((row) => String(row.number) === number);
            if (ticket) {
              event.preventDefault();
              const target = { gameId, ticket: number!, title: ticket.title };
              if (window.matchMedia?.('(min-width: 900px)').matches) setDetail(target);
              else setConversation(target);
            }
          }}
        >
          <div
            className="build-order-map"
            ref={mapRef}
            onFocusCapture={(event) => {
              if (event.target instanceof HTMLAnchorElement) focusedTicket.current = event.target.getAttribute('href');
            }}
            onBlurCapture={(event) => {
              const target = event.target;
              if (event.relatedTarget) focusedTicket.current = null;
              else
                queueMicrotask(() => {
                  if (target.isConnected) focusedTicket.current = null;
                });
            }}
          >
            {markup && <div dangerouslySetInnerHTML={{ __html: markup }} />}
            {markup && parsedOrder && <BuildOrderConnections mapRef={mapRef} order={parsedOrder} markup={markup} />}
          </div>
          {detail && detailTicket && markup && (
            <GlassPane className="build-order-detail">
              <span>#{detail.ticket}</span>
              <h3>{detailTicket.title}</h3>
              {detailProgress == null ? <span>—</span> : <GlassProgress value={detailProgress} label="Progress" />}
              {(['after', 'unblocks'] as const).map((direction) => (
                <section key={direction}>
                  <h4>{direction === 'after' ? 'After' : 'Unblocks'}</h4>
                  {related(direction).length === 0 ? (
                    <span>—</span>
                  ) : (
                    related(direction).map((ticket) => (
                      <p key={ticket.id}>
                        #{ticket.number ?? ticket.id} {ticket.title}
                      </p>
                    ))
                  )}
                </section>
              ))}
              <GlassButton onClick={() => setConversation({ ...detail, title: detailTicket.title })}>
                Open chat
              </GlassButton>
            </GlassPane>
          )}
        </div>
      )}
      {conversation &&
        feature &&
        parsedOrder?.tickets.some((ticket) => String(ticket.number) === conversation.ticket) && (
          <TicketConversation creatorId={creatorId} ticket={conversation} onClose={() => setConversation(undefined)} />
        )}
    </section>
  );
}
