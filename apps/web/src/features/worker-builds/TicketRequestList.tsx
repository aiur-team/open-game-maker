import { GlassTaskCard } from '../../components/glass';
import { withoutLinks } from '../commands-inbox/review';
import { optionImage, roundImage } from './ticket-thread';
import { isOriginal } from './review-matrix-rows';
import { reviewAge } from '../game-menu/review-age';
import { TaskThumbnail } from '../game-menu/ReviewThumbnail';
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
  const round =
    entry.kind === 'review' && entry.item.kind !== 'standalone-preview'
      ? entry.item.round
      : command &&
        rows.rounds.find(
          (item) => item.id === command?.review_round_id || item.decisionIds?.includes(command.decision_id),
        );
  const title =
    command?.question ??
    round?.question ??
    (entry.kind === 'review' && entry.item.kind !== 'round' ? entry.item.preview.title : undefined) ??
    'Review';
  const items = command?.options?.filter((item) => !isOriginal(item));
  const image =
    items?.map(optionImage).find(Boolean) ??
    roundImage(round) ??
    (entry.kind === 'review' ? entry.item.taskCommand?.options.map(optionImage).find(Boolean) : undefined);
  return (
    <GlassTaskCard
      kind={image ? 'Image' : 'Question'}
      question={withoutLinks(title)}
      media={image && <TaskThumbnail image={image} kind="Image" />}
      optionCount={items?.length ?? (round?.media.filter((item) => item.role !== 'target').length || 1)}
      requestBadge={`Round ${command?.review_number ?? round?.round ?? 1}`}
      age={reviewAge(entry.at)}
      selected={
        layout.tab === 'chat' && key === (layout.activeKey ?? reviewRowKey(rows.entries.find(isOpenReview) ?? entry))
      }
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
  const earlier = rows.entries
    .filter((entry) => entry.kind !== 'message' && entry.kind !== 'command' && entry.kind !== 'review')
    .sort((a, b) => b.at.localeCompare(a.at));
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
