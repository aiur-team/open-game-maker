import { Link } from 'react-router';

import { InstanceLogo } from './InstanceLogo';
import { GlowBackdrop } from '../features/commands-inbox/GlowBackdrop';
import '../features/commands-inbox/review-glass.css';

export function StudioBackdrop({ still }: { still?: boolean } = {}) {
  return (
    <div className="studio-backdrop" aria-hidden="true" data-gm-overlay-allowed>
      <GlowBackdrop still={still} />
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
