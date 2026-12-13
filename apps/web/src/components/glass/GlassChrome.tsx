import type { ButtonHTMLAttributes, ComponentPropsWithRef, HTMLAttributes, MouseEventHandler, ReactNode } from 'react';
import { Icon } from '../Icon';
import { GlassButton, GlassOrb, GlassPane, GlassProgress, GlassRow, GlassStatus } from './Glass';
import { glassActivation } from './activation';
import './chat-assets.css';
import './editor-composer.css';
import './editor-menu.css';

const classes = (...items: (string | undefined)[]) => items.filter(Boolean).join(' ');

export function GlassTag({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return <span {...props} className={classes('ogm-glass-tag', className)} />;
}

export function GlassMenuItem({ className, type = 'button', onClick, ...props }: ComponentPropsWithRef<'button'>) {
  return (
    <button
      {...props}
      type={type}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={classes('ogm-glass-row', 'ogm-glass-menu-item', className)}
    />
  );
}

export function GlassReviewRow({
  title,
  media,
  actionLabel = 'Review',
  className,
  ...props
}: Omit<ComponentPropsWithRef<'button'>, 'children' | 'title'> & {
  title: string;
  media?: ReactNode;
  actionLabel?: string;
}) {
  return (
    <GlassMenuItem {...props} className={classes('ogm-edit-menu-review', className)}>
      {media ? (
        <span className="ogm-edit-menu-review-media" aria-hidden="true">
          {media}
        </span>
      ) : null}
      <span className="ogm-edit-menu-review-copy">{title}</span>
      <span className="ogm-glass-button ogm-tone-warn ogm-size-sm">{actionLabel}</span>
    </GlassMenuItem>
  );
}

type ResourceChipProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  /** Percent remaining; null when the reading is unknown (shown as a dash, never as zero). */
  minerals: number | null;
  gas: number | null;
  mineralIcon: ReactNode;
  gasIcon: ReactNode;
};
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
  const known = [min, remainingGas].filter((value) => value !== null);
  const low = known.length ? Math.min(...known) : null;
  const spoken = (value: number | null) => (value === null ? 'unknown' : `${value}%`);
  return (
    <button
      {...props}
      type={type}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      aria-label={props['aria-label'] ?? `Minerals ${spoken(min)}, Gas ${spoken(remainingGas)}`}
      className={classes(
        'ogm-glass-resources',
        low === null ? undefined : low === 0 ? 'ogm-out' : low <= 10 ? 'ogm-low' : undefined,
        className,
      )}
    >
      <span aria-hidden="true">{mineralIcon}</span>
      <span>{min ?? '–'}</span>
      <span className="ogm-resource-separator" aria-hidden="true" />
      <span className="ogm-resource-gas" aria-hidden="true">
        {gasIcon}
      </span>
      <span className="ogm-resource-gas">{remainingGas ?? '–'}</span>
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

type ActivityRowProps = Omit<HTMLAttributes<HTMLDivElement>, 'onSelect'> & {
  title: string;
  detail?: string;
  compact?: boolean;
  thumbnail?: string;
  progress: number | null;
  state: 'work' | 'you' | 'done' | 'fail' | 'wait' | 'soon';
  status: string;
  onSelect?: MouseEventHandler<HTMLButtonElement>;
};
export function GlassActivityRow({
  title,
  detail,
  compact = false,
  thumbnail,
  progress,
  state,
  status,
  children,
  onSelect,
  className,
  ...props
}: ActivityRowProps) {
  return (
    <GlassRow
      {...props}
      data-state={state}
      className={classes(
        onSelect ? 'ogm-activity-actionable' : undefined,
        compact ? 'ogm-activity-compact' : undefined,
        className,
      )}
    >
      {compact && thumbnail ? <img className="ogm-activity-still" src={thumbnail} alt="" /> : null}
      <div className="ogm-activity-content" data-state={state}>
        <div className="ogm-activity-heading">
          <span>{title}</span>
          {progress !== null ? (
            <span className="ogm-activity-percent">
              {Math.max(0, Math.min(100, Number.isFinite(progress) ? progress : 0))}%
            </span>
          ) : null}
        </div>
        {progress !== null ? (
          <GlassProgress
            label={`${title} progress`}
            value={progress}
            tone={state === 'you' ? 'you' : state === 'done' ? 'done' : 'work'}
          />
        ) : null}
        {!compact && (
          <div className="ogm-activity-detail">
            <GlassStatus tone={state}>{status}</GlassStatus>
            {detail ? <span>{detail}</span> : null}
          </div>
        )}
      </div>
      {children}
      {onSelect ? (
        <GlassButton
          tone="ghost"
          className="ogm-activity-action"
          aria-label={`Open ${title}, ${status}`}
          aria-description={compact ? detail : undefined}
          onClick={onSelect}
        />
      ) : null}
    </GlassRow>
  );
}

/** `failed`: a message that did not send keeps its text, outlined in danger instead of filled. */
type MessageProps = HTMLAttributes<HTMLDivElement> & { tone: 'agent' | 'self' | 'system'; failed?: boolean };
export function GlassChatMessage({ tone, failed, className, ...props }: MessageProps) {
  return (
    <div
      {...props}
      className={classes(
        'ogm-glass-message',
        `ogm-message-${tone}`,
        failed ? 'ogm-message-failed' : undefined,
        className,
      )}
    />
  );
}

/** Wraps the existing Aiur composer; it does not implement another composer. */
export function GlassComposerChrome({
  className,
  variant,
  ...props
}: HTMLAttributes<HTMLDivElement> & { variant?: 'editor' }) {
  return (
    <div
      {...props}
      className={classes(variant === 'editor' ? 'ogm-editor-composer' : 'ogm-glass-composer', className)}
    />
  );
}

export function GlassAssetChip({ label, image, onRemove }: { label: string; image?: string; onRemove(): void }) {
  return (
    <GlassPane className="ogm-glass-asset-chip">
      {image && <img src={image} alt="" width={24} height={24} />}
      <span>{label}</span>
      <GlassOrb size="sm" aria-label={`Remove ${label}`} onClick={onRemove}>
        <Icon name="close" />
      </GlassOrb>
    </GlassPane>
  );
}

export function GlassMenu({ label, className, ...props }: HTMLAttributes<HTMLDivElement> & { label: string }) {
  return (
    <GlassPane {...props} strong role="group" aria-label={label} className={classes('ogm-glass-menu', className)} />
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

export function GlassToast({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <GlassPane {...props} strong role="status" className={classes('ogm-glass-toast', className)} />;
}
