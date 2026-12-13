import type { KeyboardEvent, ReactNode } from 'react';

import { GlassButton, GlassPane } from './Glass';
import './glass-tool-rail.css';

type Tool = {
  id: string;
  label: string;
  icon: ReactNode;
  pressed?: boolean;
  onClick?(): void;
  hideWhenCompact?: boolean;
};

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const { key, currentTarget, target } = event;
  if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'Home' && key !== 'End') return;
  const buttons = Array.from(currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(
    (button) => getComputedStyle(button).display !== 'none',
  );
  const current = buttons.indexOf(target as HTMLButtonElement);
  if (current < 0) return;
  const next = { ArrowUp: current - 1, ArrowDown: current + 1, Home: 0, End: buttons.length - 1 }[key];
  event.preventDefault();
  buttons[(next + buttons.length) % buttons.length]?.focus();
}

/** The Editor canvas's stack of icon controls. An unavailable tool keeps its position in the rail. */
export function GlassToolRail({
  label,
  tools,
  className,
}: {
  label: string;
  tools: readonly Tool[];
  className?: string;
}) {
  return (
    <GlassPane
      className={['ogm-glass-tool-rail', className].filter(Boolean).join(' ')}
      role="toolbar"
      aria-label={label}
      aria-orientation="vertical"
      onKeyDown={moveFocus}
    >
      {tools.map((tool) => (
        <GlassButton
          key={tool.id}
          tone="ghost"
          embedded
          aria-label={tool.label}
          pressed={tool.pressed}
          disabled={!tool.onClick}
          data-hide-compact={tool.hideWhenCompact || undefined}
          onClick={tool.onClick}
        >
          {tool.icon}
        </GlassButton>
      ))}
    </GlassPane>
  );
}
