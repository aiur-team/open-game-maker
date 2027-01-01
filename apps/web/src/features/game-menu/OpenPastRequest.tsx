import { GlassOrb } from '../../components/glass';
import { ReviewGlyph } from '../../components/glass/GlassReviewCard';
import { HistoricalReviewCard } from '../worker-builds/HistoricalReviewCard';
import { ReviewCommandCard } from '../worker-builds/ReviewCommandCard';
import { ledgerSummary } from '../worker-builds/decision-choice';
import { RequestChatButton } from '../worker-builds/request-row-actions';
import type { AnsweredScope } from '../worker-builds/useAnsweredReviews';
import type { PastAnswer } from './usePastRequests';

/** An answered request, opened in its list. */
export function OpenPastRequest({
  answer: { saved, session, choice },
  title,
  scope,
  onCollapse,
  onChat,
  onReply,
}: {
  answer: PastAnswer;
  title: string;
  scope: AnsweredScope;
  onCollapse(): void;
  onChat?(): void;
  onReply?(itemId?: string): void;
}) {
  const everyGame = scope.scope === 'all';
  const chat = onChat && <RequestChatButton iconOnly={!everyGame} onClick={onChat} />;
  const actions = (
    <>
      {!everyGame && chat}
      <GlassOrb size="sm" aria-label="Collapse" onClick={onCollapse}>
        <ReviewGlyph name="collapse" />
      </GlassOrb>
    </>
  );
  return (
    <div className="review-request-frame">
      {everyGame && chat}
      {session?.review ? (
        <ReviewCommandCard
          command={session.command}
          creatorId={scope.creatorId}
          answer={session.review}
          readOnly
          actions={actions}
          onAnswered={() => {}}
          onReply={onReply}
        />
      ) : saved ? (
        <HistoricalReviewCard
          title={title}
          rowKey={`answered:answer:${saved.id}`}
          entry={saved}
          choice={choice}
          note={ledgerSummary(saved)}
          actions={actions}
          onReply={onReply}
        />
      ) : null}
    </div>
  );
}
