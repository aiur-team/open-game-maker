import { useLayoutEffect, useRef, useState } from 'react';
import {
  renderReview,
  STYLES,
  type BuildOrderDocument,
  type BuildOrderTicket,
} from '../../../vendor/aiur-build-order/src/index.js';
import { GlassEmptyState, GlassOrb, GlassSelect } from '../../components/glass';
import { useBuildOrder } from './useBuildOrder';
import { BuildOrderConnections } from './BuildOrderConnections';
import { useMoveStep } from './move-step';
import { RankedBuildOrder } from './RankedBuildOrder';
import { rankedOrder, useOrderPackage } from './ranked-order';
import { ActivityBuildOrder, type ActivityBuildMedia } from './ActivityBuildOrder';
import { TicketConversation, type ConversationTarget } from './TicketConversation';
import './build-order.css';
import { Icon } from '../../components/Icon';

export function BuildOrder({
  gameId,
  creatorId,
  onBack,
  onClose,
  presentation,
  activityMedia,
  activityDesktop = false,
  onActivityTicket,
}: {
  gameId: string;
  creatorId?: string;
  onBack?: () => void;
  onClose?: () => void;
  presentation?: 'activity';
  activityMedia?: ActivityBuildMedia;
  activityDesktop?: boolean;
  onActivityTicket?: (gameId: string, ticket: string, title: string) => void;
}) {
  const [selected, setSelected] = useState<string>();
  // Only Activity follows a plan: elsewhere one that dropped its task would close the chat opened below.
  const live = presentation === 'activity';
  const build = useBuildOrder(gameId, creatorId, selected, { plan: true, live });
  const { available, feature, document: parsedOrder, loading } = build;
  const steps = useMoveStep(gameId, creatorId, feature);
  const ranked = rankedOrder(useOrderPackage(live), build.answer, gameId, build.grant);
  const error = build.error && !(ranked && build.unreadable);
  const [conversation, setConversation] = useState<ConversationTarget>();
  const openActivityTicket = (ticket: BuildOrderTicket) => {
    if (ticket.number == null) return;
    if (onActivityTicket) onActivityTicket(gameId, String(ticket.number), ticket.title);
    else setConversation({ gameId, ticket: String(ticket.number), title: ticket.title });
  };
  const sectionRef = useRef<HTMLElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const focusedTicket = useRef<string | null>(null);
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
    markup = renderReview(document, { compact: true });
  }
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
      {steps.failed && <p role="alert">Change could not be saved. Try again.</p>}
      {!loading && !error && available.length === 0 && (
        <GlassEmptyState message="No build order yet" icon={<Icon name="activityBuildOrder" />} />
      )}
      {available.length > 1 && (
        <GlassSelect aria-label="Build order" value={feature} onChange={(event) => setSelected(event.target.value)}>
          {available.map((key) => (
            <option key={key} value={key}>
              {key}
            </option>
          ))}
        </GlassSelect>
      )}
      {ranked && (
        <RankedBuildOrder
          order={ranked}
          gameId={gameId}
          media={activityMedia}
          desktop={activityDesktop}
          onMove={build.isOwnPlan ? steps.move : undefined}
          onOpen={openActivityTicket}
        />
      )}
      {presentation === 'activity' && !ranked && parsedOrder && (
        <ActivityBuildOrder
          gameId={gameId}
          order={parsedOrder}
          media={activityMedia}
          desktop={activityDesktop}
          onMove={build.isOwnPlan ? steps.move : undefined}
          onOpen={openActivityTicket}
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
              setConversation({ gameId, ticket: number!, title: ticket.title });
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
        </div>
      )}
      {conversation &&
        feature &&
        (ranked?.document ?? parsedOrder)?.tickets.some((ticket) => String(ticket.number) === conversation.ticket) && (
          <TicketConversation creatorId={creatorId} ticket={conversation} onClose={() => setConversation(undefined)} />
        )}
    </section>
  );
}
