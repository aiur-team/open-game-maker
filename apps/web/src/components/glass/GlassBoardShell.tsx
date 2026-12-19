import type { ComponentPropsWithRef } from 'react';

import { NEW_GAME_ICON_BODIES } from '../../icons-new-game';
import { Icon } from '../Icon';
import { glassActivation } from './activation';
import './board-option.css';
import './board-shell.css';

/** The Ng* boards' step dots (catalogue.css `.dots`): done, then the current `on` pill, then the rest. */
export function GlassBoardDots({ step, total, className }: { step: number; total: number; className?: string }) {
  return (
    <div className={['dots', className].filter(Boolean).join(' ')} role="img" aria-label={`Step ${step} of ${total}`}>
      {Array.from({ length: total }, (_, index) => (
        <i key={index} className={index + 1 < step ? 'done' : index + 1 === step ? 'on' : ''} />
      ))}
    </div>
  );
}

type BoardOptionProps = Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-pressed'> & {
  label: string;
  /** An ICONS name. New Game icons keep the board's own drawing, without the circle-button centring icons.ts adds. */
  icon: string;
  selected?: boolean;
  /** The Players board's inline size: 132px high, 16px label, 40px icon. */
  tall?: boolean;
};

/** The Ng* boards' option tile: `button.qt > svg + label` (NgVibe, NgWorld, NgPlayers, NgGenre). */
export function GlassBoardOption({
  label,
  icon,
  selected = false,
  tall,
  className,
  type = 'button',
  onClick,
  ...props
}: BoardOptionProps) {
  const body = NEW_GAME_ICON_BODIES[icon];
  const size = tall ? 40 : 30;
  return (
    <button
      {...props}
      type={type}
      aria-pressed={selected}
      data-tall={tall || undefined}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={['qt', className].filter(Boolean).join(' ')}
    >
      {body ? (
        <svg
          viewBox="0 0 24 24"
          width={size}
          height={size}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: body }}
        />
      ) : (
        <Icon name={icon} size={size} />
      )}
      {label}
    </button>
  );
}
