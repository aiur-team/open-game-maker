import { useRef, useState, useEffect, type ReactNode } from 'react';
import { GlassSheet } from './Glass';

/** A review detail belongs to the request list's focus scope on wide screens and owns focus on phones. */
export function GlassReviewDetail({
  title,
  children,
  hideHeading,
  onClose,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  hideHeading?: boolean;
  onClose(): void;
  className?: string;
}) {
  const detail = useRef<HTMLDivElement>(null);
  const wideViewport = () => window.innerWidth >= 900 && window.innerWidth > window.innerHeight;
  const [wide, setWide] = useState(wideViewport);
  useEffect(() => {
    detail.current?.focus();
  }, []);
  useEffect(() => {
    const resize = () => setWide(wideViewport());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  return (
    <GlassSheet
      ref={detail}
      role="dialog"
      aria-modal={!wide}
      aria-label={typeof title === 'string' ? title : 'Review'}
      className={`studio-review-detail job-conversation-dialog ${className ?? ''}`}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        } else if (event.key === 'Tab' && !wide) {
          const focusable = [
            ...(detail.current?.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
            ) ?? []),
          ].filter((element) => !element.closest('[inert]'));
          const first = focusable[0];
          const last = focusable.at(-1);
          if (!first || !last) {
            event.preventDefault();
            detail.current?.focus();
          } else if (
            event.shiftKey &&
            (document.activeElement === first || document.activeElement === detail.current)
          ) {
            event.preventDefault();
            last.focus();
          } else if (
            !event.shiftKey &&
            (document.activeElement === last || document.activeElement === detail.current)
          ) {
            event.preventDefault();
            first.focus();
          }
        }
      }}
    >
      {hideHeading ? null : <h2>{title}</h2>}
      {children}
    </GlassSheet>
  );
}
