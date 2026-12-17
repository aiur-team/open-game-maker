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
  const Row = onClick ? GlassMenuItem : GlassRow;
  return (
    <Row className="worker-review-answered" onClick={onClick}>
      <strong>{title}</strong>
      {choice && (
        <GlassStatus tone="done" title={choice}>
          {choice}
        </GlassStatus>
      )}
      {summary && summary !== choice && <span>{summary}</span>}
    </Row>
  );
}
