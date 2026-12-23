import { useId, type FocusEventHandler, type ReactNode, type RefObject } from 'react';
import { GlassOrb, GlassSheet, GlassPinnedNav, GlassTaskBack, GlassTaskMenu } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { LeaveWindow, useWindowMenu } from '../worker-builds/window-menu';
import { RequestListHeading } from './RequestListHeading';
import type { TaskScope } from './taskScopes';

export function RequestListFrame({
  page,
  back,
  scope,
  gameName,
  count,
  listKind,
  onListKindChange,
  menuBadge,
  menuProgress,
  busy,
  onFocusCapture,
  onLeave,
  onClose,
  onEscape = onClose,
  children,
}: {
  page: RefObject<HTMLDivElement | null>;
  back: RefObject<HTMLButtonElement | null>;
  scope: TaskScope;
  gameName: string;
  count: number;
  listKind: 'tasks' | 'requests';
  onListKindChange(kind: 'tasks' | 'requests'): void;
  menuBadge?: number;
  menuProgress?: number;
  busy: boolean;
  onFocusCapture: FocusEventHandler;
  /** The menu over a window from this list leads elsewhere. */
  onLeave(): void;
  onClose(): void;
  /** An open card folds first. */
  onEscape?(): void;
  children: ReactNode;
}) {
  const titleId = useId();
  const underMenu = useWindowMenu((state) => state.over !== undefined);
  return (
    <GlassSheet
      ref={page}
      inert={underMenu}
      className="studio-reviews-page g task-screen request-screen"
      data-ogm-theme="dark"
      modalTitleId={titleId}
      data-task-scope={scope}
      data-studio-menu-boundary
      data-gm-overlay-allowed
      onFocusCapture={onFocusCapture}
      onKeyDown={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (event.key === 'Escape') {
          event.stopPropagation();
          if (busy) return;
          onEscape();
        } else if (event.key === 'Tab') {
          event.stopPropagation();
          const buttons = [
            ...(page.current?.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
            ) ?? []),
          ];
          if (event.shiftKey && document.activeElement === buttons[0]) {
            event.preventDefault();
            buttons.at(-1)?.focus();
          } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
            event.preventDefault();
            buttons[0]?.focus();
          }
        }
      }}
    >
      <span id={titleId} className="sr">
        Tasks
      </span>
      {scope !== 'game' && (
        <div className="glows" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
      )}
      {scope === 'game' ? (
        <header className="request-editor-head">
          <h2 className="h3">{gameName}</h2>
          <GlassOrb ref={back} aria-label="Close" size="sm" disabled={busy} onClick={onClose}>
            <Icon name="close" />
          </GlassOrb>
        </header>
      ) : (
        <GlassPinnedNav className="top ogm-pinned-nav-column">
          <GlassTaskBack ref={back} aria-label="Back to menu" disabled={busy} onClick={onClose} />
          <RequestListHeading
            scope={scope}
            gameName={gameName}
            count={count}
            listKind={listKind}
            busy={busy}
            onChange={onListKindChange}
          />
          <GlassTaskMenu
            aria-label="Menu"
            badge={scope === 'all' ? undefined : menuBadge || undefined}
            percent={listKind === 'tasks' ? menuProgress : undefined}
            disabled={busy}
            onClick={onClose}
          />
        </GlassPinnedNav>
      )}
      <LeaveWindow value={onLeave}>{children}</LeaveWindow>
    </GlassSheet>
  );
}
