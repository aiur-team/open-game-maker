import type { ComponentPropsWithRef, ReactNode } from 'react';
import { GlassPane } from './Glass';
import './glass-feedback.css';

type ChatStepProps = ComponentPropsWithRef<'div'> & { state: 'done' | 'working' };

export function GlassChatStep({ state, children, className, ...props }: ChatStepProps) {
  return (
    <div {...props} className={['ogm-glass-chat-step', className].filter(Boolean).join(' ')}>
      {state === 'done' ? (
        <svg
          className="ogm-glass-chat-step-check"
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          role="img"
          aria-label="Completed"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      ) : (
        <span className="ogm-glass-chat-step-dot" role="img" aria-label="In progress" />
      )}
      {children}
    </div>
  );
}

/**
 * The agent's working line in a chat (core #3049, shared with the game chat's, #2973): an animation, not words. The
 * words are for screen readers only.
 */
export function GlassWorkingLine({
  label = 'Working',
  className,
  ...props
}: ComponentPropsWithRef<'div'> & { label?: string }) {
  return (
    <div
      {...props}
      className={['ogm-glass-working', className].filter(Boolean).join(' ')}
      role="status"
      aria-label={label}
    >
      <i />
      <i />
      <i />
    </div>
  );
}

type EmptyStateProps = Omit<ComponentPropsWithRef<'div'>, 'children'> & {
  message: string;
  icon?: ReactNode;
  action?: ReactNode;
};

export function GlassEmptyState({ message, icon, action, className, ...props }: EmptyStateProps) {
  return (
    <GlassPane {...props} className={['ogm-glass-empty-state', className].filter(Boolean).join(' ')}>
      {icon != null && (
        <span className="ogm-glass-empty-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span>{message}</span>
      {action}
    </GlassPane>
  );
}
