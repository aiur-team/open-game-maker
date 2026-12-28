import type { CSSProperties } from 'react';
import { GlassButton } from './Glass';
import { GlassSelectionDots } from './GlassSelectionDots';
import './new-game.css';

type Appearance = 'canvas' | 'new-game';

export function GlassStepDots({
  step,
  total,
  appearance = 'canvas',
  tone,
}: {
  /** The current step, starting at 1. */
  step: number;
  total: number;
  appearance?: Appearance;
  tone?: 'create';
}) {
  return (
    <div
      className="new-dots dots"
      data-tone={tone}
      data-appearance={appearance}
      role="img"
      aria-label={`Step ${step} of ${total}`}
    >
      {Array.from({ length: total }, (_, index) => (
        <i key={index} data-state={index + 1 < step ? 'done' : index + 1 === step ? 'current' : undefined} />
      ))}
    </div>
  );
}

export function GlassPickCapacity({ count, capacity }: { count: number; capacity: number }) {
  return (
    <div className="ogm-pick-capacity">
      <span>Pick up to {capacity}</span>
      <GlassSelectionDots count={count} max={capacity} />
    </div>
  );
}

export function GlassFontPreview({
  title,
  subtitle,
  image,
  titleStyle,
  subtitleStyle,
  appearance = 'canvas',
}: {
  title: string;
  subtitle: string;
  image?: string | null;
  titleStyle?: CSSProperties;
  subtitleStyle?: CSSProperties;
  appearance?: Appearance;
}) {
  return (
    <div className="new-font-preview" data-appearance={appearance} role="img" aria-label={`${title}. ${subtitle}`}>
      {image && <img src={image} alt="" />}
      <span className="new-font-preview-shade" />
      <div className="new-font-preview-copy">
        <span className="new-font-preview-title" style={titleStyle}>
          {title}
        </span>
        <span className="new-font-preview-subtitle" style={subtitleStyle}>
          {subtitle}
        </span>
      </div>
    </div>
  );
}

type FontStyleControl = { pressed: boolean; onClick?: () => void };

export function GlassFontStyles({
  label,
  bold,
  italic,
}: {
  label: string;
  bold?: FontStyleControl;
  italic?: FontStyleControl;
}) {
  return (
    <span className="ogm-font-styles" role="group" aria-label={`${label} font style`}>
      {bold && (
        <GlassButton
          aria-label={`Bold ${label}`}
          tone={bold.pressed ? 'info' : 'glass'}
          pressed={bold.pressed}
          disabled={!bold.onClick}
          onClick={bold.onClick}
        >
          <b>B</b>
        </GlassButton>
      )}
      {italic && (
        <GlassButton
          aria-label={`Italic ${label}`}
          tone={italic.pressed ? 'info' : 'glass'}
          pressed={italic.pressed}
          disabled={!italic.onClick}
          onClick={italic.onClick}
        >
          <i>I</i>
        </GlassButton>
      )}
    </span>
  );
}
