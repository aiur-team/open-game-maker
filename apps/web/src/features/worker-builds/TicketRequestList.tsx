import { GlassTaskCard } from '../../components/glass';
import { withoutLinks } from '../commands-inbox/review';
import { optionImage, roundImage } from './ticket-thread';
import { ConversationReviewRows } from './ConversationReviewRows';
import { isOpenReview, reviewRowKey } from './review-row-key';
import { useReviewLayout } from './TicketReviewLayout';
import type { ComponentProps } from 'react';

type Rows = ComponentProps<typeof ConversationReviewRows>;

function RequestRow({ entry, ...rows }: Rows & { entry: Rows['entries'][number] }) {
  const layout = useReviewLayout()!;
  const key = reviewRowKey(entry);
  if (entry.kind !== 'command' && entry.kind !== 'review') return null;
  if (
    layout.tab !== 'chat' &&
    (layout.expandedList === key ||
      (layout.tab === 'reviews' &&
        !layout.expandedList &&
        key === reviewRowKey(rows.entries.find(isOpenReview) ?? entry)))
  )
    return <ConversationReviewRows {...rows} mode="list" entries={[entry]} />;
  const command = entry.kind === 'command' ? entry.item : undefined;
  const round = entry.kind === 'review' && entry.item.kind !== 'standalone-preview' ? entry.item.round : undefined;
  const title =
    command?.question ??
    round?.question ??
    (entry.kind === 'review' && entry.item.kind !== 'round' ? entry.item.preview.title : undefined) ??
    'Review';
  const image = command ? optionImage(command.options?.[0]) : roundImage(round);
  return (
    <GlassTaskCard
      kind={image ? 'Image' : 'Question'}
      question={withoutLinks(title)}
      media={image && <img src={image} alt="" />}
      optionCount={command?.options?.length ?? round?.media?.length ?? 1}
      openLabel={`Open request: ${withoutLinks(title)}`}
      onOpen={() => {
        if (layout.tab === 'chat') layout.selectOpen(key);
        else layout.setExpandedList(key);
      }}
    />
  );
}

export function TicketRequestList(rows: Rows) {
  const open = rows.entries.filter(isOpenReview);
  const earlier = rows.entries.filter(
    (entry) => entry.kind !== 'message' && entry.kind !== 'command' && entry.kind !== 'review',
  );
  return (
    <div className="ticket-request-list task-list task-screen ogm-board" aria-label="Ticket requests">
      {open.length > 0 && (
        <section className="task-section" aria-label="Requests">
          <h2 className="cap">
            Requests <span className="cnt">{open.length}</span>
          </h2>
          {open.map((entry) => (
            <RequestRow key={reviewRowKey(entry)} {...rows} entry={entry} />
          ))}
        </section>
      )}
      {earlier.length > 0 && (
        <section className="task-section" aria-label="Earlier requests">
          <h2 className="cap">
            Earlier requests <span className="cnt">{earlier.length}</span>
          </h2>
          <ConversationReviewRows {...rows} mode="list" entries={earlier} />
        </section>
      )}
    </div>
  );
}
