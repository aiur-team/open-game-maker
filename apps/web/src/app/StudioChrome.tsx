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

/** Route header that shares the studio Menu's top row. */
export function StudioPageHeader({
  title,
  onBack,
  backRef,
  backLabel = 'Back',
  action,
}: {
  title: string;
  onBack: () => void;
  backRef?: Ref<HTMLButtonElement>;
  backLabel?: string;
  action?: ReactNode;
}) {
  return (
    <GlassPinnedNav className="studio-page-header">
      <GlassOrb ref={backRef} size="sm" aria-label={backLabel} onClick={onBack}>
        <Icon name="caretLeft" />
      </GlassOrb>
      <h1>{title}</h1>
      {action && <div className="studio-page-action">{action}</div>}
    </GlassPinnedNav>
  );
}
