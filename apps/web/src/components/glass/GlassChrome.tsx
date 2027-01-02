import type { ButtonHTMLAttributes, ComponentPropsWithRef, HTMLAttributes, ReactNode } from 'react';
import { combinedPercent } from './combined-percent';
import { Icon } from '../Icon';
import { CatalogueIcon } from './CatalogueIcon';
import { GlassOrb, GlassPane, GlassProgress, GlassRow, GlassStatus } from './Glass';
import { glassActivation } from './activation';
import { GlassMessageText } from './GlassMessageText';
import './chat-assets.css';
import './talk-board.css';

const classes = (...items: (string | undefined)[]) => items.filter(Boolean).join(' ');

export function GlassTag({
  className,
  tone,
  size,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: 'danger'; size?: 'sm' }) {
  return (
    <span
      {...props}
      className={classes(
        'ogm-glass-tag',
        tone && `ogm-tag-${tone}`,
        size === 'sm' ? 'ogm-tag-sm' : undefined,
        className,
      )}
    />
  );
}

export function GlassMenuItem({
  className,
  type = 'button',
  onClick,
  card,
  ...props
}: ComponentPropsWithRef<'button'> & { card?: { image?: string; emphasis?: 'attention' } }) {
  const { children, ...buttonProps } = props;
  return (
    <button
      {...buttonProps}
      type={type}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      data-card-emphasis={card?.emphasis}
      className={classes('ogm-glass-row', 'ogm-glass-menu-item', card && 'ogm-menu-glossy ogm-glass-card', className)}
    >
      {card?.image && <img className="ogm-glass-card-image" src={card.image} alt="" loading="lazy" />}
      {children}
    </button>
  );
}

type ResourceChipProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  /** Percent remaining; null when the reading is unknown (left out of the figure, never counted as zero). */
  minerals: number | null;
  gas: number | null;
  mineralIcon: ReactNode;
  gasIcon: ReactNode;
};
/** The meter's warning border, once Minerals or Gas has 10% or nothing left. */
export function resourceWarning(minerals: number | null, gas: number | null) {
  const low = Math.min(minerals ?? 100, gas ?? 100);
  return low <= 0 ? 'ogm-out' : low <= 10 ? 'ogm-low' : undefined;
}

/** Minerals and Gas as one combined figure (#4035); the border warns as soon as either of them runs low. */
export function GlassResourceChip({
  minerals,
  gas,
  mineralIcon,
  gasIcon,
  className,
  type = 'button',
  onClick,
  ...props
}: ResourceChipProps) {
  const percent = (value: number | null) =>
    value === null ? null : Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const min = percent(minerals);
  const remainingGas = percent(gas);
  const spoken = (value: number | null) => (value === null ? 'unknown' : `${value}%`);
  return (
    <button
      {...props}
      type={type}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      aria-label={props['aria-label'] ?? `Minerals ${spoken(min)}, Gas ${spoken(remainingGas)}`}
      className={classes('ogm-glass-resources', resourceWarning(min, remainingGas), className)}
    >
      {/* A lone reading shows its own icon only, so it is not taken for both. */}
      {(min !== null || remainingGas === null) && <span aria-hidden="true">{mineralIcon}</span>}
      {(remainingGas !== null || min === null) && <span aria-hidden="true">{gasIcon}</span>}
      <span>{combinedPercent(min, remainingGas) ?? '–'}</span>
    </button>
  );
}

export function GlassActivityBanner({
  className,
  type = 'button',
  children,
  endIcon,
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { endIcon?: ReactNode }) {
  return (
    <button
      {...props}
      type={type}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={classes('ogm-glass-banner', className)}
    >
      <span className="ogm-banner-pulse" aria-hidden="true" />
      <span className="ogm-banner-text">{children}</span>
      {endIcon != null && <span aria-hidden="true">{endIcon}</span>}
    </button>
  );
}

type ActivityRowProps = HTMLAttributes<HTMLDivElement> & {
  title: string;
  detail: string;
  progress: number;
  state: 'work' | 'you' | 'done' | 'fail' | 'wait' | 'soon';
  status: string;
};
export function GlassActivityRow({ title, detail, progress, state, status, children, ...props }: ActivityRowProps) {
  return (
    <GlassRow {...props}>
      <div className="ogm-activity-content" data-state={state}>
        <div className="ogm-activity-heading">
          <span>{title}</span>
          <span>{Math.max(0, Math.min(100, Number.isFinite(progress) ? progress : 0))}%</span>
        </div>
        <GlassProgress
          label={`${title} progress`}
          value={progress}
          tone={state === 'you' ? 'you' : state === 'done' ? 'done' : 'work'}
        />
        <div className="ogm-activity-detail">
          <GlassStatus tone={state}>{status}</GlassStatus>
          <span>{detail}</span>
        </div>
      </div>
      {children}
    </GlassRow>
  );
}

/**
 * `failed`: a message that did not send keeps its text, outlined in danger instead of filled.
 * `text`: words someone wrote, shown with their Markdown formatted above any `children` (#3518).
 * `spoken`: the words were dictated, so NewGameChat.dc.html's voice mark stands above them.
 */
type MessageProps = HTMLAttributes<HTMLDivElement> & {
  tone: 'agent' | 'self' | 'system';
  failed?: boolean;
  text?: string;
  spoken?: boolean;
};
const SPOKEN_BARS = [6, 14, 10, 16, 8, 12];
export function GlassChatMessage({ tone, failed, text, spoken, className, children, ...props }: MessageProps) {
  return (
    <div
      {...props}
      className={classes(
        'ogm-glass-message',
        `ogm-message-${tone}`,
        failed ? 'ogm-message-failed' : undefined,
        className,
      )}
    >
      {spoken && (
        <span className="ogm-message-wave" aria-hidden="true">
          {SPOKEN_BARS.map((height) => (
            <i key={height} style={{ height }} />
          ))}
        </span>
      )}
      {text?.trim() ? <GlassMessageText text={text} /> : null}
      {children}
    </div>
  );
}

/** Wraps the existing Aiur composer; it does not implement another composer. */
export function GlassComposerChrome({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={classes('ogm-glass-composer', className)} />;
}

export function GlassAssetChip({
  label,
  image,
  view,
  review,
  note,
  onRemove,
  onOpen,
  no,
}: {
  label: string;
  /** The number a thing pointed at has in the words (#4467). */
  no?: number;
  image?: string;
  /** The image is the game itself, not a thing in it: wider, and filled to its edges. */
  view?: boolean;
  review?: 'want' | 'avoid';
  note?: string;
  onRemove?(): void;
  /** Opens its review. */
  onOpen?(chip: HTMLElement): void;
}) {
  return (
    <GlassPane className="ogm-glass-asset-chip" data-vote={review} data-opens-review={onOpen ? '' : undefined}>
      {onOpen && (
        <button
          type="button"
          className="ogm-glass-asset-chip-open"
          aria-label={`Review ${label}`}
          aria-haspopup="dialog"
          onClick={(event) => onOpen(event.currentTarget)}
        />
      )}
      {no !== undefined && <span className="ogm-glass-asset-chip-no">{no}</span>}
      {image && <img src={image} alt="" data-view={view ? '' : undefined} width={view ? 36 : 24} height={24} />}
      {review && (
        <span
          className="ogm-glass-asset-chip-vote"
          role="img"
          aria-label={review === 'want' ? 'Thumbs up' : 'Thumbs down'}
        >
          <Icon name={review === 'want' ? 'thumbsUp' : 'thumbsDown'} />
        </span>
      )}
      <span>{label}</span>
      {note && <small className="ogm-glass-asset-chip-note">{note}</small>}
      {onRemove && (
        <GlassOrb size="sm" aria-label={`Remove ${label}`} onClick={onRemove}>
          <CatalogueIcon name="close" size={14} />
        </GlassOrb>
      )}
    </GlassPane>
  );
}

export function GlassMenu({
  label,
  layout = 'grid',
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { label: string; layout?: 'grid' | 'list' }) {
  return (
    <GlassPane
      {...props}
      strong
      role="group"
      aria-label={label}
      className={classes('ogm-glass-menu', layout === 'list' ? 'ogm-menu-list' : undefined, className)}
    />
  );
}

type ResourceMeterProps = HTMLAttributes<HTMLDivElement> & {
  resource: 'minerals' | 'gas';
  value: number | null;
  icon: ReactNode;
  detail: string;
  progressLabel?: string;
};
export function GlassResourceMeter({
  resource,
  value,
  icon,
  detail,
  progressLabel,
  className,
  ...props
}: ResourceMeterProps) {
  const percent = value !== null && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
  const name = resource === 'minerals' ? 'Minerals' : 'Gas';
  return (
    <div
      {...props}
      className={classes(
        'ogm-glass-meter',
        percent === null ? 'ogm-unknown' : undefined,
        percent === 0 ? 'ogm-out' : percent !== null && percent <= 10 ? 'ogm-low' : undefined,
        className,
      )}
    >
      <div className="ogm-meter-heading">
        <span className="ogm-meter-icon" aria-hidden="true">
          {icon}
        </span>
        <span>{name}</span>
        <strong>{percent === null ? 'Unknown' : `${percent}%`}</strong>
      </div>
      {percent !== null && (
        <GlassProgress label={progressLabel ?? `${name} remaining`} value={percent} tone={resource} />
      )}
      <span className="ogm-meter-detail">{detail}</span>
    </div>
  );
}

export function GlassToast({
  className,
  icon,
  action,
  announce = true,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & { icon?: ReactNode; action?: ReactNode; announce?: boolean }) {
  const role = announce ? 'status' : undefined;
  if (!action) {
    return (
      <GlassPane {...props} strong role={role} className={classes('ogm-glass-toast', className)}>
        {children}
      </GlassPane>
    );
  }
  return (
    <GlassPane {...props} strong className={classes('ogm-glass-toast ogm-toast-actionable', className)}>
      {icon && (
        <span className="ogm-toast-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="ogm-toast-text" role={role}>
        {children}
      </span>
      {action}
    </GlassPane>
  );
}
