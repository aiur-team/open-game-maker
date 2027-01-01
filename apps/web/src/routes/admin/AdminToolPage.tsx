import { useCallback, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { Icon } from '../../components/Icon';
import { GlassOrb, GlassPinnedNav } from '../../components/glass';
import { useControllerNavigation } from '../../lib/input/controller-navigation';
import kit from '../glass-kit.module.css';
import '../settings/settings.css';
import './admin-tool.css';

/** The page of an admin tool (AdminImport.dc.html): the rimmed Back orb, the centred title and one column. */
export function AdminToolPage({
  title,
  back,
  children,
}: {
  title: string;
  back: string | (() => void);
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const page = useRef<HTMLDivElement>(null);
  const goBack = useCallback(() => (typeof back === 'string' ? navigate(back) : back()), [navigate, back]);
  useControllerNavigation(page, true, goBack);
  return (
    <div ref={page} className="settings-admin-tool settings-screen settings-glass">
      <div className={kit.glows} data-settings-glow aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <GlassPinnedNav className="settings-glass-header">
        <GlassOrb size="sm" aria-label="Back" onClick={goBack}>
          <Icon name="back" size={18} />
        </GlassOrb>
        <h1>{title}</h1>
      </GlassPinnedNav>
      <div className="settings-glass-content">{children}</div>
    </div>
  );
}
