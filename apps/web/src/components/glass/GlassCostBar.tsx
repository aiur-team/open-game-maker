import './cost-bar.css';

/**
 * What was spent, what the period will cost and where the limit is, on one track (AdminCosts.dc.html `.ac-bar`): solid is
 * spent, faint is the forecast, the line is a limit that spending or the forecast has passed. Without `spent` there is no
 * reading and the track is an empty dashed line.
 */
export function GlassCostBar({
  spent,
  forecast,
  limit,
  label,
  tone,
}: {
  spent: number | null;
  forecast: number;
  limit: number;
  label?: string;
  tone?: 'near' | 'over' | 'off';
}) {
  if (spent === null) return <span className="ogm-cost-bar" data-empty="" />;
  const max = Math.max(spent, forecast, limit);
  const at = (value: number) => `${Math.min(100, max ? (value / max) * 100 : 0).toFixed(1)}%`;
  return (
    <span className="ogm-cost-bar" data-tone={tone} role="img" aria-label={label}>
      <i style={{ width: at(forecast) }} />
      <b style={{ width: at(spent) }} />
      {max > limit && <u style={{ left: at(limit) }} />}
    </span>
  );
}
