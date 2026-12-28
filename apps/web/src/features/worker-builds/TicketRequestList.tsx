import { GlassTaskCard, GlassTaskRows, GlassTaskSection } from '../../components/glass';
import { withoutLinks } from '../commands-inbox/review';
import { optionImage, roundImage } from './ticket-thread';
import { roundAsks } from './ticket-rounds';
import { isOriginal } from './review-matrix-rows';
import { roundLabel } from './review-card-model';
import { reviewAge } from '../game-menu/review-age';
import { TaskThumbnail } from '../game-menu/ReviewThumbnail';
import { ConversationReviewRows } from './ConversationReviewRows';
import { isOpenReview, reviewRowKey, sameRequestKey } from './review-row-key';
import { useReviewLayout } from './TicketReviewLayout';
import { useGamePicture } from './useTaskHeader';
import type { ComponentProps } from 'react';

type Rows = ComponentProps<typeof ConversationReviewRows>;
type Entry = Rows['entries'][number];

/** An open request's row. In a chat with both columns on screen it opens beside the list, over the message bar. */
function RequestRow({
  entry,
  rounds,
  cover,
  active,
}: {
  entry: Entry;
  rounds: Rows['rounds'];
  cover?: string;
  active: boolean;
}) {
  const layout = useReviewLayout()!;
  const key = reviewRowKey(entry);
  const command = entry.kind === 'command' ? entry.item : undefined;
  const round =
    entry.kind === 'review' && entry.item.kind !== 'standalone-preview'
      ? entry.item.round
      : command && rounds.find((item) => item.id === command?.review_round_id || roundAsks(item, command.decision_id));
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
      media={(image || cover) && <TaskThumbnail image={image} cover={cover} kind="Image" />}
      optionCount={items?.length ?? (round?.media.filter((item) => item.role !== 'target').length || 1)}
      requestBadge={roundLabel(round?.round)}
      age={reviewAge(entry.at)}
      selected={active}
      openLabel={`Open request: ${withoutLinks(title)}`}
      onOpen={() => {
        if (layout.tab === 'chat') layout.selectOpen(key);
        else layout.setExpandedList(key);
      }}
    />
  );
}

/** A task's requests: the ones that wait on the creator, with the answered ones behind "Past Requests". */
export function TicketRequestList(rows: Rows) {
  const layout = useReviewLayout()!;
  const cover = useGamePicture(rows.gameId).image;
  const open = rows.entries.filter(isOpenReview);
  const past = rows.entries
    .filter((entry) => entry.kind !== 'message' && entry.kind !== 'command' && entry.kind !== 'review')
    .sort((a, b) => b.at.localeCompare(a.at));
  if (!open.length && !past.length) return null;
  const chatting = layout.tab === 'chat';
  const listRow = (entry: Entry) => <ConversationReviewRows {...rows} mode="list" entries={[entry]} />;
  const activeKey = layout.activeKey ?? (open[0] && reviewRowKey(open[0]));
  return (
    <div className="ticket-request-list task-list task-screen ogm-board">
      <GlassTaskSection
        label="Requests"
        count={open.length}
        past={{
          below: true,
          label: 'Past Requests',
          count: past.length,
          rows: past.map((entry) => {
            const key = reviewRowKey(entry);
            return { key, open: layout.expandedList === key, node: listRow(entry) };
          }),
        }}
      >
        <GlassTaskRows
          attention
          rows={open.map((entry) => {
            const key = reviewRowKey(entry);
            return !chatting && sameRequestKey(layout.expandedList, key)
              ? { key, open: true, node: listRow(entry) }
              : {
                  key,
                  node: (
                    <RequestRow
                      entry={entry}
                      rounds={rows.rounds}
                      cover={cover}
                      active={chatting && sameRequestKey(activeKey, key)}
                    />
                  ),
                };
          })}
        />
      </GlassTaskSection>
    </div>
  );
}
