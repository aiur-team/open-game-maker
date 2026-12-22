import { GlassMenuItem, GlassRow, GlassStatus } from '../../components/glass';

export function AnsweredReviewCard({
  title,
  summary,
  choice,
  onClick,
}: {
  title: string;
  summary: string;
  choice?: string;
  onClick?: () => void;
}) {
  return onClick ? (
    <GlassMenuItem className="worker-review-answered" onClick={onClick}>
      <strong>{title}</strong>
      {choice && (
        <GlassStatus tone="done" title={choice}>
          {choice}
        </GlassStatus>
      )}
      {summary && summary !== choice && <span>{summary}</span>}
    </GlassMenuItem>
  ) : (
    <GlassRow className="worker-review-answered">
      <strong>{title}</strong>
      {choice && (
        <GlassStatus tone="done" title={choice}>
          {choice}
        </GlassStatus>
      )}
      {summary && summary !== choice && <span>{summary}</span>}
    </GlassRow>
  );
}
