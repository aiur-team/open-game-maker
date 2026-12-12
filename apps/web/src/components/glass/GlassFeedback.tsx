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

type EmptyStateProps = Omit<ComponentPropsWithRef<'div'>, 'children'> & {
  message: string;
  icon?: ReactNode;
  action?: ReactNode;
  tone?: 'glass' | 'done';
};

export function GlassEmptyState({ message, icon, action, className, tone = 'glass', ...props }: EmptyStateProps) {
  const Surface = tone === 'done' ? 'div' : GlassPane;
  return (
    <Surface
      {...props}
      className={['ogm-glass-empty-state', tone === 'done' && 'ogm-empty-done', className].filter(Boolean).join(' ')}
    >
      {icon != null && (
        <span className="ogm-glass-empty-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span>{message}</span>
      {action}
    </Surface>
  );
}

export function GlassDropZone({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return <div {...props} className={['ogm-glass-drop-zone', className].filter(Boolean).join(' ')} />;
}
