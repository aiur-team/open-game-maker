import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Icon } from '../../components/Icon';
import { GlassOrb } from '../../components/glass';
import { useControllerNavigation } from '../../lib/input/controller-navigation';
import kit from '../glass-kit.module.css';
import './settings.css';

const MODAL = '[aria-modal="true"]';
const FOCUS_CONTROL = 'button:not(:disabled), a[href]';

/** The ground every app settings page sits on: back orb, centred title, rows straight on the page. */
export function SettingsPage({
  title,
  subtitle,
  className,
  back,
  replaceBack = false,
  controllerNavigation = false,
  layout,
  children,
}: {
  title: string;
  subtitle?: string;
  className?: string;
  back: string | -1 | (() => void);
  replaceBack?: boolean;
  controllerNavigation?: boolean;
  layout?: 'admin-tool';
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const pageRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const goBack = useCallback(() => {
    if (typeof back === 'function') back();
    else if (back === -1) void navigate(-1);
    else void navigate(back, { replace: replaceBack });
  }, [navigate, back, replaceBack]);
  const ground = layout === 'admin-tool' ? 'settings-admin-tool' : kit.g;

  useLayoutEffect(() => {
    const page = pageRef.current;
    const backButton = backRef.current;
    if (!controllerNavigation || !page || !backButton) return;
    backButton.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented || !(target instanceof HTMLElement)) return;
      const menu = page
        .closest('.app-chrome')
        ?.querySelector<HTMLButtonElement>('button[aria-controls="studio-menu-panel"]');
      const menuOpen = menu?.getAttribute('aria-expanded') === 'true';
      const menuPanel = menuOpen ? document.getElementById('studio-menu-panel') : null;
      const scope = menuPanel ?? page;
      if (target === document.body) {
        // A control can lose focus when its drill-down changes layout or its data refreshes.
        const otherModal = [...document.querySelectorAll(MODAL)].some(
          (modal) => modal !== menuPanel && !modal.closest('[hidden], [inert], [aria-hidden="true"]'),
        );
        if (otherModal) return;
      } else if (target !== menu && !scope.contains(target)) {
        return;
      }
      if (target.closest('input, select, textarea, [contenteditable="true"]')) return;
      const modal = target.closest(MODAL);
      if (modal && modal !== menuPanel) return;

      if (event.key === 'Enter' && target.matches(FOCUS_CONTROL)) {
        // Keep spatial navigation from cancelling native Enter or the gamepad's fallback click.
        event.stopPropagation();
        return;
      }

      if (event.key === 'Escape' && !menuOpen) {
        event.preventDefault();
        (page.querySelector<HTMLButtonElement>('[data-resource-back]') ?? backButton).click();
        return;
      }

      const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      if (!horizontal && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      const controls = [...scope.querySelectorAll<HTMLElement>(FOCUS_CONTROL)];
      if (!menuOpen && menu && horizontal) controls.splice(1, 0, menu);
      const visible = controls.filter(
        (control) => control.tabIndex >= 0 && !control.closest('[hidden], [inert], [aria-hidden="true"]'),
      );
      // Back and Menu share a header. Crossing the header uses Left and Right, while Down enters the page.
      const current = menu && target === menu && !horizontal ? 0 : visible.indexOf(target);
      const next = visible[Math.max(0, Math.min(visible.length - 1, current + step))];
      if (!next) return;
      event.preventDefault();
      event.stopPropagation();
      next.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [controllerNavigation]);

  useControllerNavigation(pageRef, layout === 'admin-tool', goBack);

  return (
    <div ref={pageRef} className={[ground, 'settings-screen', 'settings-glass', className].filter(Boolean).join(' ')}>
      <div className={kit.glows} data-settings-glow aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <header className="settings-glass-header">
        <GlassOrb ref={backRef} size="sm" aria-label="Back" onClick={goBack}>
          <Icon name="caretLeft" />
        </GlassOrb>
        {subtitle ? (
          <div>
            <h1>{title}</h1>
            <span className="settings-glass-subtitle">{subtitle}</span>
          </div>
        ) : (
          <h1>{title}</h1>
        )}
      </header>
      <div className="settings-glass-content">{children}</div>
    </div>
  );
}
