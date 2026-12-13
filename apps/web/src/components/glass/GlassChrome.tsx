import type { ButtonHTMLAttributes, ComponentPropsWithRef, HTMLAttributes, ReactNode } from 'react';
import { Icon } from '../Icon';
import { GlassOrb, GlassPane, GlassProgress, GlassRow, GlassStatus } from './Glass';
import { glassActivation } from './activation';
import './chat-assets.css';

const classes = (...items: (string | undefined)[]) => items.filter(Boolean).join(' ');

export function GlassTag({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return <span {...props} className={classes('ogm-glass-tag', className)} />;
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
      <span aria-hidden="true">{gasIcon}</span>
      <span>{remainingGas ?? '–'}</span>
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
export function GlassComposerChrome({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={classes('ogm-glass-composer', className)} />;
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
  period?: string;
  extraDetail?: string;
  progressLabel?: string;
  presentation?: 'remaining' | 'used';
};
export function GlassResourceMeter({
  resource,
  value,
  icon,
  detail,
  period,
  extraDetail,
  progressLabel,
  presentation = 'remaining',
  className,
  ...props
}: ResourceMeterProps) {
  const percent = value !== null && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
  const name = resource === 'minerals' ? 'Minerals' : 'Gas';
  const isUsed = presentation === 'used';
  const remaining = percent === null ? null : isUsed ? 100 - percent : percent;
  const reset = (
    <span className="ogm-meter-detail">
      {detail}
      {period && <span className="ogm-meter-period">{period}</span>}
      {extraDetail && <span className="ogm-meter-period">{extraDetail}</span>}
    </span>
  );
  return (
    <div
      {...props}
      className={classes(
        'ogm-glass-meter',
        isUsed ? `ogm-glass-pane ogm-meter-used ogm-meter-${resource}` : undefined,
        percent === null ? 'ogm-unknown' : undefined,
        remaining === 0 ? 'ogm-out' : remaining !== null && remaining <= 10 ? 'ogm-low' : undefined,
        className,
      )}
    >
      <div className="ogm-meter-heading">
        <span className="ogm-meter-icon" aria-hidden="true">
          {icon}
        </span>
        <span>{name}</span>
        {!isUsed && <strong>{percent === null ? 'Unknown' : `${percent}%`}</strong>}
      </div>
      {isUsed && (
        <span className="ogm-meter-usage">
          <strong>{percent === null ? 'Unknown' : `${percent}%`}</strong>
          {percent !== null && <span>used</span>}
        </span>
      )}
      {percent !== null && (
        <GlassProgress label={progressLabel ?? `${name} ${presentation}`} value={percent} tone={resource} />
      )}
      {reset}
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
