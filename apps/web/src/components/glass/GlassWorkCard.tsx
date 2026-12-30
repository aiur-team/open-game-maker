import type { ComponentProps, ReactNode, SyntheticEvent } from 'react';
import { Icon } from '../Icon';
import { useFocusable } from '../../lib/input/focus';
import { GlassProgress, GlassRow } from './Glass';
import { GlassMenuItem } from './GlassChrome';
import { placeholderLooks, type PlaceholderLook } from './placeholder-gradient';
import './glass-work-card.css';
import './glass-work-card-gradients.css';
import './glass-work-card-build-order.css';
import './glass-work-table.css';
import './glass-work-progress.css';

type Props = {
  title: string;
  titleBadge?: ReactNode;
  detail?: string;
  image?: string | null;
  fallbackKey?: string;
  /** From `placeholderLooks`, for a card in a list. */
  fallbackLook?: PlaceholderLook;
  metrics?: ReactNode;
  variant?:
    | 'game'
    | 'activity'
    | 'board'
    | 'build-order'
    | 'timeline'
    | 'thumbnail'
    | 'table-action'
    | 'build-order-wave'
    | 'build-order-path';
  /** `unknown` when an error hid it: the bar stays empty and the number says N/A. */
  progress?: number | 'unknown' | null;
  /** `wait` mutes the number of a task that waits. */
  progressTone?: 'work' | 'you' | 'done' | 'wait';
  /** The bar colour its gradient keeps clear of, for a card that shows no bar. */
  gradientTone?: 'work' | 'you';
  compact?: boolean;
  leading?: ReactNode;
  selected?: boolean;
  blocked?: boolean;
  critical?: boolean;
  status?: ReactNode;
  className?: string;
  'aria-label'?: string;
  spatialFocus?: boolean;
  onSelect?(): void;
  disclosure?: { expanded: boolean; controls: string; toggle(): void };
};

/** Portrait artwork can keep the relevant top or bottom in a wide preview without stretching. */
export function markPortraitImage(event: SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  image.toggleAttribute('data-portrait', image.naturalHeight > image.naturalWidth);
}

/** A readable title and metrics over an optional, decorative cover from the work itself. */
export function GlassWorkCard({
  title,
  titleBadge,
  detail,
  image,
  fallbackKey,
  fallbackLook,
  metrics,
  variant,
  progress,
  progressTone,
  gradientTone,
  compact,
  leading,
  selected,
  blocked,
  critical,
  status,
  className,
  'aria-label': ariaLabel,
  spatialFocus,
  onSelect,
  disclosure,
}: Props) {
  const wave = variant === 'build-order-wave';
  const percentAtBottom = variant === 'board' || wave;
  const ticketCard =
    variant === 'activity' ||
    variant === 'board' ||
    wave ||
    variant === 'build-order-path' ||
    variant === 'build-order';
  const illustrated = image || fallbackKey != null;
  const cardClass = [
    'ogm-work-card',
    ticketCard && 'ogm-card-surface',
    illustrated && 'ogm-work-card-illustrated',
    variant && `ogm-work-card-${variant}`,
    compact && 'ogm-work-card-compact',
    selected && 'ogm-work-card-selected',
    blocked && 'ogm-work-card-blocked',
    critical && 'ogm-work-card-critical',
    progressTone === 'you' && 'ogm-work-card-attention',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const cover = image ? (
    <img className="ogm-work-card-media" src={image} alt="" loading="lazy" onLoad={markPortraitImage} />
  ) : fallbackKey != null ? (
    <span
      className="ogm-work-card-media"
      {...(fallbackLook ?? placeholderLooks([fallbackKey])[0])}
      data-bar={gradientTone}
      aria-hidden="true"
    />
  ) : null;
  if (variant === 'thumbnail')
    return (
      <span className={cardClass} aria-hidden="true">
        {cover}
      </span>
    );
  if (variant === 'timeline') {
    return (
      <span className={cardClass} title={title}>
        {cover}
        <span className="ogm-work-card-title">{title}</span>
      </span>
    );
  }

  const unknown = progress === 'unknown';
  const known = typeof progress === 'number' && Number.isFinite(progress);
  const percent = known ? Math.max(0, Math.min(100, progress)) : unknown ? 0 : null;
  const progressLabel = ticketCard ? `${title} progress` : 'Minerals share';
  const percentLabel =
    ticketCard && !compact && percent != null ? (
      <span className="ogm-work-card-percent" data-tone={unknown ? 'wait' : progressTone}>
        {unknown ? 'N/A' : `${Math.round(percent)}%`}
      </span>
    ) : null;
  const contents = (
    <>
      {cover}
      {leading && (
        <span className="ogm-work-card-leading" aria-hidden="true">
          {leading}
        </span>
      )}
      <span className="ogm-work-card-copy">
        <span className="ogm-work-card-heading">
          <span className="ogm-work-card-title">
            {title}
            {titleBadge ? <> {titleBadge}</> : null}
          </span>
          {!percentAtBottom && percentLabel}
        </span>
        {!ticketCard && detail && <small>{detail}</small>}
        {!compact && percent != null && (
          <GlassProgress
            as="span"
            className="ogm-work-card-progress"
            tone={progressTone === 'wait' ? 'work' : (progressTone ?? (ticketCard ? 'work' : 'minerals'))}
            label={progressLabel}
            value={percent}
            aria-hidden="true"
          />
        )}
        {percentAtBottom && percentLabel}
        {wave && status && <span className="ogm-work-card-wave-state">{status}</span>}
        {!compact && ((!wave && status) || (ticketCard && detail)) && (
          <span className="ogm-work-card-status-line">
            {!wave && status}
            {ticketCard && detail && <small>{detail}</small>}
          </span>
        )}
      </span>
      {compact && status}
      {metrics != null && <span className="ogm-work-card-metrics">{metrics}</span>}
      {disclosure && <Icon name={disclosure.expanded ? 'caretUp' : 'caretRight'} />}
    </>
  );

  const interact = disclosure?.toggle ?? onSelect;
  const Button = spatialFocus ? SpatialWorkCardButton : GlassMenuItem;
  return interact ? (
    <Button
      className={cardClass}
      aria-label={ariaLabel}
      aria-expanded={disclosure?.expanded}
      aria-controls={disclosure?.controls}
      aria-pressed={disclosure ? undefined : selected}
      aria-description={blocked ? 'Blocked by a dependency' : undefined}
      onClick={interact}
    >
      {contents}
    </Button>
  ) : (
    <GlassRow className={cardClass}>{contents}</GlassRow>
  );
}

function SpatialWorkCardButton(props: ComponentProps<typeof GlassMenuItem>) {
  const { ref, focusSelf } = useFocusable();
  return <GlassMenuItem {...props} ref={ref} onFocus={() => focusSelf()} />;
}
