import './glass-waiting-dot.css';

/** The Menu orb's orange mark at its smallest, without a number: something in here has not been looked at. */
export function GlassWaitingDot({ id, label }: { id?: string; label: string }) {
  return (
    <span id={id} className="ogm-waiting-dot">
      <span className="sr">{label}</span>
    </span>
  );
}
