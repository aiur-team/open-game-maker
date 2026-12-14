import './glass-timeline-span.css';

export function GlassTimelineSpan({
  start,
  width,
  progress,
  tone = 'wait',
  blocked = false,
  selected = false,
}: {
  start?: number;
  width?: number;
  progress?: number | null;
  tone?: 'work' | 'you' | 'done' | 'fail' | 'wait';
  blocked?: boolean;
  selected?: boolean;
}) {
  return (
    <span className="ogm-glass-timeline-track" data-selected={selected || undefined} aria-hidden="true">
      {blocked && start != null && (
        <i className="ogm-glass-timeline-dependency" style={{ insetInlineStart: `max(0px, ${start}% - 12px)` }} />
      )}
      {start != null && width != null && (
        <span
          className="ogm-glass-timeline-span"
          data-tone={tone}
          data-blocked={blocked || undefined}
          style={{ insetInlineStart: `${start}%`, inlineSize: `${width}%` }}
        >
          {!blocked && progress != null && <span style={{ inlineSize: `${Math.max(0, Math.min(100, progress))}%` }} />}
        </span>
      )}
    </span>
  );
}
