import { useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { Link } from 'react-router';

import { Icon } from '../components/Icon';
import { GlassOrb, GlassPinnedNav } from '../components/glass';
import { InstanceLogo } from './InstanceLogo';
import { GlowBackdrop } from '../features/commands-inbox/GlowBackdrop';
import '../features/commands-inbox/review-glass.css';

const approvedDesktopQuery = '(min-width: 1280px) and (height > 600px)';

function subscribeApprovedDesktop(onChange: () => void) {
  const media = window.matchMedia?.(approvedDesktopQuery);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

function approvedDesktopSnapshot() {
  return window.matchMedia?.(approvedDesktopQuery).matches ?? false;
}

export function useApprovedDesktopLayout() {
  return useSyncExternalStore(subscribeApprovedDesktop, approvedDesktopSnapshot, () => false);
}

export function StudioBackdrop() {
  return (
    <div className="studio-backdrop" aria-hidden="true" data-gm-overlay-allowed>
      <GlowBackdrop />
    </div>
  );
}

export function StudioLogo() {
  return (
    <Link className="studio-logo" to="/" aria-label="Open Game Maker">
      <InstanceLogo defaultSource="/brand/gm.webp" alt="" />
    </Link>
  );
}

/**
 * Route header that shares the studio Menu's top row, with the canvas's plain orbs. `bar="top"` is the canvas's `.top`
 * (glass.css:131), as on Settings; without it the bar is the admin boards' `.top.hd`.
 */
export function StudioPageHeader({
  title,
  onBack,
  backRef,
  action,
  bar,
}: {
  title: string;
  onBack: () => void;
  backRef?: Ref<HTMLButtonElement>;
  action?: ReactNode;
  bar?: 'top';
}) {
  return (
    <GlassPinnedNav
      material="canvas"
      className={bar === 'top' ? 'studio-page-header studio-page-header-top' : 'studio-page-header'}
    >
      <GlassOrb ref={backRef} size="sm" material="canvas" aria-label="Back" onClick={onBack}>
        <Icon name="back" size={18} />
      </GlassOrb>
      <h1>{title}</h1>
      {action && <div className="studio-page-action">{action}</div>}
    </GlassPinnedNav>
  );
}
