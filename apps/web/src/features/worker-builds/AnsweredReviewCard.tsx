import { GlassMenuItem, GlassRow } from '../../components/glass';

export function AnsweredReviewCard({
  title,
  summary,
  onClick,
}: {
  title: string;
  summary: string;
  onClick?: () => void;
}) {
  return onClick ? (
    <GlassMenuItem className="worker-review-answered" onClick={onClick}>
      <strong>{title}</strong>
      <span>{summary}</span>
    </GlassMenuItem>
  ) : (
    <GlassRow className="worker-review-answered">
      <strong>{title}</strong>
      <span>{summary}</span>
    </GlassRow>
  );
}
