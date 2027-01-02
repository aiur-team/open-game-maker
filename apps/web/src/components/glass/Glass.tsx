import type { ButtonHTMLAttributes, ComponentPropsWithRef, HTMLAttributes, ReactNode, Ref } from 'react';
import { Link, type LinkProps } from 'react-router';

import { glassActivation } from './activation';
import './glass.css';
import './glass-card.css';
import './glass-edge.css';
import '../../glass-edge-tokens.css';
import './glass-progress.css';
import './glass-catalogue-button.css';
import './glass-canvas-button.css';
import './glass-quiet-orb.css';
import './glass-solid-orb.css';
import './glass-progress-waiting.css';
import './play-fill.css';

type Tone = 'glass' | 'go' | 'create' | 'warn' | 'info' | 'danger' | 'ghost' | 'glassy' | 'light';
type Size = 'sm' | 'md' | 'lg';
const classes = (...items: (string | undefined | false)[]) => items.filter(Boolean).join(' ');

type ButtonProps = ComponentPropsWithRef<'button'> & {
  tone?: Tone;
  size?: Size | 'sheet';
  /** Size a large button like the default pill on short landscape screens. */
  compactLandscape?: boolean;
  block?: boolean;
  /** Set false to keep the fill without the coloured action shadow. */
  glow?: boolean;
  /** Keep a disabled danger action visibly red. */
  retainDanger?: boolean;
  embedded?: boolean;
  accent?: 'go' | 'create' | 'warn' | 'info' | 'danger' | 'live';
  /** Use the selected tone's border and elevation instead of the default glass rim. */
  rim?: 'glass' | 'tone';
  /** On canvas material the default is the body face; `display` is the canvas's `a.btn`. */
  labelStyle?: 'display' | 'body';
  /** Use a pressable card, a labelled portrait still, or an icon pill that rounds in short landscape viewports. */
  shape?: 'pill' | 'card' | 'screenshot' | 'compact-orb';
  /** The catalogue's darker secondary button material, or the UX canvas's plain `.btn` (screens ported from it). */
  material?: 'catalogue' | 'canvas';
  /** With the canvas material: the canvas's `.gb` cut edge, light above and below and dark at the sides. */
  edge?: 'cut';
  /** An on/off toggle: sets aria-pressed, and the on state is solid. */
  pressed?: boolean;
};
export function GlassButton({
  tone = 'glass',
  size = 'md',
  compactLandscape,
  block,
  glow,
  retainDanger,
  embedded,
  accent,
  rim = 'glass',
  labelStyle,
  shape = 'pill',
  material,
  edge,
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
        compactLandscape && 'ogm-landscape-compact',
        block && 'ogm-block',
        glow === false && 'ogm-no-action-glow',
        retainDanger && 'ogm-retain-danger',
        embedded && 'ogm-embedded',
        shape !== 'pill' && `ogm-shape-${shape}`,
        material === 'catalogue' && 'ogm-button-catalogue',
        material === 'canvas' && 'ogm-button-canvas',
        (tone === 'glassy' || (tone === 'ghost' && accent === 'danger')) && accent && `ogm-accent-${accent}`,
        rim === 'tone' && 'ogm-rim-tone',
        edge && `ogm-edge-${edge}`,
        labelStyle && `ogm-button-label-${labelStyle}`,
        pressed !== undefined && 'ogm-toggle',
        className,
      )}
    />
  );
}

type OrbProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  'aria-label': string;
  ref?: Ref<HTMLButtonElement>;
  tone?: 'glass' | 'go' | 'create' | 'info' | 'danger' | 'live' | 'quiet';
  size?: Size | 'fab';
  badge?: ReactNode;
  /** Set false to keep the fill without the coloured action shadow. */
  glow?: boolean;
  /** A deeper translucent fill keeps glass orbs readable over game artwork. */
  overArtwork?: boolean;
  /** The UX canvas's plain `.orb`, or an opaque glass fill for controls above scrolling content. */
  material?: 'canvas' | 'solid';
  /** With the canvas material: the canvas's `.gb` cut edge, light above and below and dark at the sides. */
  edge?: 'cut';
  /** An on/off toggle: sets aria-pressed, and the on state is solid. */
  pressed?: boolean;
};

const orbClasses = (tone: NonNullable<OrbProps['tone']>, size: NonNullable<OrbProps['size']>, className?: string) =>
  classes('ogm-glass-orb', `ogm-tone-${tone}`, `ogm-size-${size}`, className);

export function GlassOrb({
  tone = 'glass',
  size = 'md',
  badge,
  glow,
  overArtwork,
  material,
  edge,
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
      className={orbClasses(
        tone,
        size,
        classes(
          glow === false && 'ogm-no-action-glow',
          overArtwork && 'ogm-orb-over-artwork',
          material !== undefined && `ogm-orb-${material}`,
          edge && `ogm-edge-${edge}`,
          pressed !== undefined && 'ogm-toggle',
          className,
        ),
      )}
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

/** The one play triangle: every Play or Resume button shows it instead of the word. */
export function GlassPlayIcon({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d="M6.5 5.5v13l11-6.5z" fill="currentColor" />
    </svg>
  );
}

type PlayButtonProps = Omit<
  OrbProps,
  'aria-label' | 'aria-labelledby' | 'badge' | 'children' | 'pressed' | 'tone' | 'material'
> & {
  'aria-label'?: string;
  material?: 'canvas';
  wide?: boolean;
  /** A wide pill (implies wide) that takes the rest of its row and keeps only the triangle when its label does not fit. */
  fill?: boolean;
  label?: string;
  tone?: 'glass' | 'go';
  to?: never;
  href?: never;
};
type PlayLinkProps = Pick<OrbProps, 'className' | 'size' | 'aria-describedby'> & {
  'aria-label'?: string;
  material?: 'canvas';
  wide?: never;
  fill?: never;
  label?: never;
  tone?: never;
} & ((Pick<LinkProps, 'to' | 'onClick'> & { href?: never }) | { href: string; to?: never });

/** The app's game launch action. Links retain native link navigation and buttons act in place. */
export function GlassPlayButton({
  className,
  size = 'md',
  wide,
  fill,
  label,
  tone,
  material,
  ...props
}: PlayButtonProps | PlayLinkProps) {
  const playClass = classes('ogm-glass-play', className);
  const linkClass = classes(playClass, material && `ogm-orb-${material}`);
  const icon = <GlassPlayIcon size={wide ? 28 : 24} />;

  if (props.to !== undefined) {
    return (
      <Link {...props} className={orbClasses('go', size, linkClass)} aria-label={props['aria-label'] ?? 'Play'}>
        {icon}
      </Link>
    );
  }
  if (props.href !== undefined) {
    return (
      <a {...props} className={orbClasses('go', size, linkClass)} aria-label={props['aria-label'] ?? 'Play'}>
        {icon}
      </a>
    );
  }
  if (wide || fill) {
    // Pill or circle, the button shows only the triangle; the word is its accessible name.
    const word = label ?? props['aria-label'] ?? 'Play';
    return (
      <GlassButton
        {...props}
        material={material}
        className={classes(playClass, fill && 'ogm-play-fill')}
        tone={tone ?? 'go'}
        size="lg"
        aria-label={props['aria-label'] ?? word}
      >
        {icon}
      </GlassButton>
    );
  }
  return (
    <GlassOrb
      {...props}
      material={material}
      className={playClass}
      tone={tone ?? 'go'}
      size={size}
      aria-label={props['aria-label'] ?? 'Play'}
    >
      {icon}
    </GlassOrb>
  );
}

type PaneProps = ComponentPropsWithRef<'div'> & {
  strong?: boolean;
  tint?: 'go' | 'create' | 'warn' | 'info' | 'danger' | 'live';
  surface?: 'card' | 'well';
  /** The UX canvas's flat card (`.rc-card`): card fill and a faint ink edge, no glass rim, blur or shadow. */
  material?: 'canvas';
  /** The UX canvas's `.gb`: a cut edge, light above and below and dark at the sides, over the pane's own fill. */
  edge?: 'cut';
};
export function GlassPane({ strong, tint, surface, material, edge, className, ...props }: PaneProps) {
  return (
    <div
      {...props}
      className={classes(
        'ogm-glass-pane',
        strong && 'ogm-strong',
        surface !== undefined && `ogm-glass-${surface}`,
        tint && 'ogm-tint',
        tint && `ogm-tone-${tint}`,
        material === 'canvas' && 'ogm-pane-canvas',
        edge && `ogm-edge-${edge}`,
        className,
      )}
    />
  );
}

export function GlassSheet({
  className,
  placement = 'inset',
  modalTitleId,
  ...props
}: ComponentPropsWithRef<'div'> & {
  placement?: 'inset' | 'bottom';
  surface?: PaneProps['surface'];
  edge?: PaneProps['edge'];
  /** Mark a sheet with its own keyboard navigation as modal, using the visible title. */
  modalTitleId?: string;
}) {
  return (
    <GlassPane
      {...props}
      {...(modalTitleId ? { role: 'dialog', 'aria-modal': true, 'aria-labelledby': modalTitleId } : {})}
      strong
      className={classes('ogm-glass-sheet', placement === 'bottom' && 'ogm-bottom', className)}
    />
  );
}

type StatusProps = Omit<ComponentPropsWithRef<'span'>, 'children'> & {
  children: ReactNode;
  tone: 'work' | 'you' | 'done' | 'fail' | 'wait' | 'soon';
  emblem?: boolean;
  size?: 'sm';
};
export function GlassStatus({ tone, emblem, size, className, ...props }: StatusProps) {
  return (
    <span
      {...props}
      className={classes(
        'ogm-glass-status',
        `ogm-status-${tone}`,
        size === 'sm' && 'ogm-size-sm',
        emblem && 'ogm-status-emblem',
        className,
      )}
    />
  );
}

export function GlassRow({
  className,
  size,
  material,
  ...props
}: HTMLAttributes<HTMLDivElement> & { size?: 'sm'; material?: 'card' }) {
  return (
    <div
      {...props}
      className={classes(
        'ogm-glass-row',
        size === 'sm' && 'ogm-row-sm',
        material === 'card' && 'ogm-row-card',
        className,
      )}
    />
  );
}

type SwitchProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'role' | 'aria-checked' | 'onChange'> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** The UX canvas's plain `.switch`. Dark theme only. */
  material?: 'canvas';
};
export function GlassSwitch({
  checked,
  onCheckedChange,
  material,
  className,
  type = 'button',
  onClick,
  ...props
}: SwitchProps) {
  return (
    <button
      {...props}
      type={type}
      role="switch"
      aria-checked={checked}
      className={classes('ogm-glass-switch', material === 'canvas' && 'ogm-switch-canvas', className)}
      onClick={glassActivation(props['aria-disabled'], (event) => {
        onClick?.(event);
        if (!event.defaultPrevented) onCheckedChange(!checked);
      })}
    />
  );
}

/** `plain` is the browser's own field, for a colour. */
type GlassInputProps = ComponentPropsWithRef<'input'> & { variant?: 'glass' | 'flat' | 'plain' };

export function GlassInput({ variant = 'glass', className, ...props }: GlassInputProps) {
  const own = variant !== 'plain' && 'ogm-glass-input';
  return <input {...props} className={classes(own, variant === 'flat' && 'ogm-input-flat', className) || undefined} />;
}

export function GlassTextarea({ className, ...props }: ComponentPropsWithRef<'textarea'>) {
  return <textarea {...props} className={classes('ogm-glass-input', className)} />;
}

type ProgressProps = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
  value: number;
  label: string;
  as?: 'div' | 'span';
  tone?: 'work' | 'you' | 'done' | 'minerals' | 'gas' | 'combined' | 'waiting';
  size?: 'md' | 'lg';
};
export function GlassProgress({
  value,
  label,
  tone = 'work',
  size = 'md',
  as: Element = 'div',
  className,
  ...props
}: ProgressProps) {
  const percent = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  return (
    <Element
      {...props}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={classes('ogm-glass-progress', `ogm-progress-${tone}`, size === 'lg' && 'ogm-progress-lg', className)}
    >
      <span style={{ width: `${percent}%` }} />
    </Element>
  );
}
