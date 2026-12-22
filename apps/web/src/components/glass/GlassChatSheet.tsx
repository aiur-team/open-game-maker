import type { ReactNode } from 'react';
import { Icon } from '../Icon';
import { GlassOrb } from './Glass';
import { GlassDialog } from './GlassDialog';
import { GlassPinnedNav } from './GlassPinnedNav';
import './chat-sheet.css';

/** AgentChat's bottom sheet keeps the current screen visible and delegates focus to GlassDialog. */
export function GlassChatSheet({
  title,
  meta,
  className,
  backdropClassName,
  onClose,
  onOpenActivity,
  children,
}: {
  title: string;
  meta?: ReactNode;
  className?: string;
  backdropClassName?: string;
  onClose(): void;
  onOpenActivity?(): void;
  children: ReactNode;
}) {
  return (
    <GlassDialog
      backdropClassName={['ogm-chat-sheet-scrim', backdropClassName].filter(Boolean).join(' ')}
      title={title}
      className={['ogm-glass-chat-sheet', 'chat-sheet', className].filter(Boolean).join(' ')}
      placement="bottom"
      onClose={onClose}
      renderHeading={(heading, id) => (
        <>
          <div className="chat-grab" aria-hidden="true" />
          <GlassPinnedNav className="chat-head pinned-nav">
            <div className="tt">
              <h2 className="h3" id={id}>
                {heading}
              </h2>
              {meta && <div className="meta">{meta}</div>}
            </div>
            {onOpenActivity && (
              <GlassOrb
                size="sm"
                aria-label="All conversations"
                onClick={() => {
                  onClose();
                  onOpenActivity();
                }}
              >
                <Icon name="menuActivity" className="chat-activity-icon" />
              </GlassOrb>
            )}
            <GlassOrb size="sm" aria-label="Minimise" onClick={onClose}>
              <Icon name="caretDown" />
            </GlassOrb>
          </GlassPinnedNav>
        </>
      )}
    >
      {children}
    </GlassDialog>
  );
}
