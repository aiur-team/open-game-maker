import { useCallback, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { StudioPageHeader } from '../../app/StudioChrome';
import { Icon } from '../../components/Icon';
import { GlassOrb, GlassPinnedNav } from '../../components/glass';
import { useControllerNavigation } from '../../lib/input/controller-navigation';
import kit from '../glass-kit.module.css';
import './settings.css';

/** The ground every app settings page sits on: back orb, centred title, rows straight on the page. */
export function SettingsPage({
  title,
  back,
  alignWithMenu,
  layout,
  children,
}: {
  title: string;
  back: string | (() => void);
  alignWithMenu?: boolean;
  layout?: 'admin-tool';
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const page = useRef<HTMLDivElement>(null);
  const goBack = useCallback(() => (typeof back === 'string' ? navigate(back) : back()), [navigate, back]);
  const ground = layout === 'admin-tool' ? 'settings-admin-tool' : kit.g;

  useControllerNavigation(page, layout === 'admin-tool', goBack);

  return (
    <div ref={page} className={`${ground} settings-screen settings-glass`}>
      <div className={kit.glows} data-settings-glow aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      {alignWithMenu ? (
        <StudioPageHeader bar="top" title={title} onBack={goBack} />
      ) : (
        <GlassPinnedNav className="settings-glass-header">
          <GlassOrb size="sm" aria-label="Back" onClick={goBack}>
            <Icon name="caretLeft" />
          </GlassOrb>
          <h1>{title}</h1>
        </GlassPinnedNav>
      )}
      <div className="settings-glass-content">{children}</div>
    </div>
  );
}
