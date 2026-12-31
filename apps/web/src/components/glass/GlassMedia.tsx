import type { ButtonHTMLAttributes, ComponentPropsWithRef, HTMLAttributes, ReactNode } from 'react';
import { glassActivation } from './activation';
import './glass.css';
import './glass-review.css';
import './glass-option-picture.css';
import './look-tile.css';

const classes = (...items: (string | undefined | false)[]) => items.filter(Boolean).join(' ');
type Accent = 'go' | 'create' | 'warn' | 'info' | 'danger' | 'live';

type OptionProps = Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-pressed'> & {
  label: string;
  icon: ReactNode;
  selected?: boolean;
  accent: Accent;
  /** `picture`: the icon is a 4:3 picture that fills the tile's top, over a large label and its detail. */
  material?: 'catalogue' | 'device' | 'picture';
  /** A short line under the label. */
  detail?: string;
  /** A marker the caller places over the tile, such as a suggestion badge. */
  badge?: ReactNode;
};

export function GlassOption({
  label,
  icon,
  selected,
  accent,
  material,
  badge,
  detail,
  className,
  type = 'button',
  onClick,
  ...props
}: OptionProps) {
  return (
    <button
      {...props}
      type={type}
      aria-pressed={selected}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={classes('ogm-glass-option', `ogm-tone-${accent}`, material && `ogm-option-${material}`, className)}
    >
      <span className="ogm-option-icon" aria-hidden>
        {icon}
      </span>
      {badge}
      <span className="ogm-option-label">{label}</span>
      {detail ? <span className="ogm-option-detail">{detail}</span> : null}
    </button>
  );
}

type LookTileProps = Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-pressed'> & {
  label: string;
  /** The art (or icon) and badges drawn inside the board's `.im` frame. */
  art: ReactNode;
  selected?: boolean;
  other?: boolean;
};

/** New Game Look tile: the NgLook board's `button.look > span.im + span.nm` markup, styled in new-game.css. */
export function LookTile({
  label,
  art,
  selected,
  other,
  className,
  type = 'button',
  onClick,
  ...props
}: LookTileProps) {
  return (
    <button
      {...props}
      type={type}
      aria-pressed={selected}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={classes('look', selected && 'on', className)}
    >
      <span className={other ? 'im other' : 'im'}>{art}</span>
      <span className="nm">{label}</span>
    </button>
  );
}

type CoverProps = Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'> & {
  title: string;
  image: string;
  imageAlt?: string;
  logo?: string;
  /** The cover art already contains the game's logo. */
  logoInArt?: boolean;
  aspect?: 'wide' | 'phone';
  badges?: ReactNode;
};

export function GlassCover({
  title,
  image,
  imageAlt = '',
  logo,
  logoInArt = false,
  aspect = 'wide',
  badges,
  className,
  ...props
}: CoverProps) {
  return (
    <div {...props} className={classes('ogm-glass-cover', `ogm-cover-${aspect}`, className)}>
      <img src={image} alt={logoInArt ? title : imageAlt} data-parallax-art />
      {logo && !logoInArt && <img className="ogm-cover-logo" src={logo} alt={title} />}
      {!logo && !logoInArt && (
        <>
          <span className="ogm-cover-shade" aria-hidden="true" />
          <div className="ogm-cover-meta">
            <span className="ogm-cover-name">{title}</span>
          </div>
        </>
      )}
      {badges && <div className="ogm-cover-badges">{badges}</div>}
    </div>
  );
}

type ChoiceProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label' | 'aria-pressed'> & {
  'aria-label': string;
  letter: string;
  selected: boolean;
  presentation?: 'review';
  children: ReactNode;
};

export function GlassChoice({
  letter,
  selected,
  children,
  presentation,
  className,
  type = 'button',
  onClick,
  ...props
}: ChoiceProps) {
  if (!props['aria-label'].trim()) throw new Error('GlassChoice requires a non-empty aria-label');
  return (
    <button
      {...props}
      type={type}
      aria-pressed={selected}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={classes('ogm-glass-choice', presentation === 'review' && 'ogm-choice-review', className)}
    >
      {children}
      <span className="ogm-choice-letter" aria-hidden="true">
        {letter}
      </span>
    </button>
  );
}

type PictureChoiceProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label' | 'aria-pressed'> & {
  label: string;
  /** Drawn on the picture. */
  letter?: string;
  /** The option's picture or looping clip, drawn above the label. */
  media?: ReactNode;
  /** A short line under the label, such as the builder's pick. */
  detail?: ReactNode;
  /** Pressed state, for a choice that stays answered. Leave out for a plain tap target. */
  selected?: boolean;
  /** Shows the option without a tap target, while it can't be answered yet. */
  readOnly?: boolean;
};

export function GlassPictureChoice({
  letter,
  label,
  media,
  detail,
  selected,
  readOnly = false,
  className,
  style,
  type = 'button',
  onClick,
  ...props
}: PictureChoiceProps) {
  const contents = (
    <>
      {media && (
        <span className="ogm-choice-media" aria-hidden="true">
          {media}
          {letter && <span className="ogm-choice-letter">{letter}</span>}
        </span>
      )}
      {(!media || label !== letter) && <span className="ogm-choice-label">{label}</span>}
      {detail && <span className="ogm-choice-detail">{detail}</span>}
    </>
  );
  const pictureClass = classes('ogm-glass-choice', 'ogm-choice-picture', className);
  if (readOnly)
    return (
      <div className={pictureClass} style={style}>
        {contents}
      </div>
    );
  return (
    <button
      {...props}
      type={type}
      style={style}
      aria-label={label}
      aria-pressed={selected}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={pictureClass}
    >
      {contents}
    </button>
  );
}
