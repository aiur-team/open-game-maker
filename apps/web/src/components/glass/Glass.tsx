import type {
  ButtonHTMLAttributes,
  ComponentPropsWithRef,
  HTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  Ref,
  TextareaHTMLAttributes,
} from 'react';
import { Link, type LinkProps } from 'react-router';

import { glassActivation } from './activation';
import './glass.css';

type Tone = 'glass' | 'go' | 'create' | 'warn' | 'info' | 'danger' | 'ghost' | 'glassy';
type Size = 'sm' | 'md' | 'lg';
const classes = (...items: (string | undefined | false)[]) => items.filter(Boolean).join(' ');

type ButtonProps = ComponentPropsWithRef<'button'> & {
  tone?: Tone;
  size?: Size;
  block?: boolean;
  embedded?: boolean;
  accent?: 'go' | 'create' | 'warn' | 'info' | 'danger' | 'live';
  /** card: a pressable card (radius lg, content laid out by the screen) instead of a pill. */
  shape?: 'pill' | 'card';
  /** An on/off toggle: sets aria-pressed, and the on state is solid. */
  pressed?: boolean;
};
export function GlassButton({
  tone = 'glass',
  size = 'md',
  block,
  embedded,
  accent,
  shape = 'pill',
  pressed,
  className,
  type = 'button',
  onClick,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      type={type}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={classes(
        'ogm-glass-button',
        `ogm-tone-${tone}`,
        `ogm-size-${size}`,
        block && 'ogm-block',
        embedded && 'ogm-embedded',
        shape === 'card' && 'ogm-shape-card',
        tone === 'glassy' && accent && `ogm-accent-${accent}`,
        pressed !== undefined && 'ogm-toggle',
        className,
      )}
    />
  );
}

type OrbProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  'aria-label': string;
  ref?: Ref<HTMLButtonElement>;
  tone?: 'glass' | 'go' | 'create' | 'info' | 'danger' | 'live';
  size?: Size | 'fab';
  badge?: ReactNode;
  /** An on/off toggle: sets aria-pressed, and the on state is solid. */
  pressed?: boolean;
};

const orbClasses = (tone: NonNullable<OrbProps['tone']>, size: NonNullable<OrbProps['size']>, className?: string) =>
  classes('ogm-glass-orb', `ogm-tone-${tone}`, `ogm-size-${size}`, className);

export function GlassOrb({
  tone = 'glass',
  size = 'md',
  badge,
  pressed,
  className,
  type = 'button',
  children,
  onClick,
  ...props
}: OrbProps) {
  if (!props['aria-label'].trim()) throw new Error('GlassOrb requires a non-empty aria-label');
  return (
    <button
      {...props}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      type={type}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={orbClasses(tone, size, classes(pressed !== undefined && 'ogm-toggle', className))}
    >
      {children}
      {badge != null && (
        <span className="ogm-glass-badge" aria-hidden="true">
          {badge}
        </span>
      )}
    </button>
  );
}

type PlayButtonProps = Omit<OrbProps, 'aria-label' | 'aria-labelledby' | 'badge' | 'children' | 'pressed' | 'tone'> & {
  wide?: boolean;
  to?: never;
  href?: never;
};
type PlayLinkProps = Pick<OrbProps, 'className' | 'size' | 'aria-describedby'> & { wide?: never } & (
    (Pick<LinkProps, 'to' | 'onClick'> & { href?: never }) | { href: string; to?: never }
  );

/** The app's game launch action. Links retain native link navigation and buttons act in place. */
export function GlassPlayButton({ className, size = 'md', wide, ...props }: PlayButtonProps | PlayLinkProps) {
  const playClass = classes('ogm-glass-play', className);
  const iconSize = wide ? 28 : 24;
  const icon = (
    <svg viewBox="0 0 24 24" width={iconSize} height={iconSize} aria-hidden="true">
      <path d="M6.5 5.5v13l11-6.5z" fill="currentColor" />
    </svg>
  );

  if (props.to !== undefined) {
    return (
      <Link {...props} className={orbClasses('go', size, playClass)} aria-label="Play">
        {icon}
      </Link>
    );
  }
  if (props.href !== undefined) {
    return (
      <a {...props} className={orbClasses('go', size, playClass)} aria-label="Play">
        {icon}
      </a>
    );
  }
  if (wide) {
    return (
      <GlassButton {...props} className={playClass} tone="go" size="lg" aria-label="Play">
        {icon}
      </GlassButton>
    );
  }
  return (
    <GlassOrb {...props} className={playClass} tone="go" size={size} aria-label="Play">
      {icon}
    </GlassOrb>
  );
}

type PaneProps = ComponentPropsWithRef<'div'> & {
  strong?: boolean;
  tint?: 'go' | 'create' | 'warn' | 'info' | 'danger' | 'live';
};
export function GlassPane({ strong, tint, className, ...props }: PaneProps) {
  return (
    <div
      {...props}
      className={classes(
        'ogm-glass-pane',
        strong && 'ogm-strong',
        tint && 'ogm-tint',
        tint && `ogm-tone-${tint}`,
        className,
      )}
    />
  );
}

export function GlassSheet({
  className,
  placement = 'inset',
  ...props
}: ComponentPropsWithRef<'div'> & { placement?: 'inset' | 'bottom' }) {
  return (
    <GlassPane
      {...props}
      strong
      className={classes('ogm-glass-sheet', placement === 'bottom' && 'ogm-bottom', className)}
    />
  );
}

type StatusProps = Omit<HTMLAttributes<HTMLSpanElement>, 'children'> & {
  children: ReactNode;
  tone: 'work' | 'you' | 'done' | 'fail' | 'wait' | 'soon';
};
export function GlassStatus({ tone, className, ...props }: StatusProps) {
  return <span {...props} className={classes('ogm-glass-status', `ogm-status-${tone}`, className)} />;
}

export function GlassRow({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={classes('ogm-glass-row', className)} />;
}

type SwitchProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'role' | 'aria-checked' | 'onChange'> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
};
export function GlassSwitch({ checked, onCheckedChange, className, type = 'button', onClick, ...props }: SwitchProps) {
  return (
    <button
      {...props}
      type={type}
      role="switch"
      aria-checked={checked}
      className={classes('ogm-glass-switch', className)}
      onClick={glassActivation(props['aria-disabled'], (event) => {
        onClick?.(event);
        if (!event.defaultPrevented) onCheckedChange(!checked);
      })}
    />
  );
}

export function GlassInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={classes('ogm-glass-input', className)} />;
}

export function GlassTextarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={classes('ogm-glass-input', className)} />;
}

type ProgressProps = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
  value: number;
  label: string;
  tone?: 'work' | 'you' | 'done' | 'minerals' | 'gas';
};
export function GlassProgress({ value, label, tone = 'work', className, ...props }: ProgressProps) {
  const percent = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  return (
    <div
      {...props}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={classes('ogm-glass-progress', `ogm-progress-${tone}`, className)}
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}
