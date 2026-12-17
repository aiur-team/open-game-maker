import { useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { GlassBoardButton, GlassPinnedNav } from '../../components/glass';
import { useControllerNavigation } from '../../lib/input/controller-navigation';
import { useEnergy } from './api';
import { ResourceAdmin } from './ResourceAdmin';
import { ResourceBalances } from './ResourceBalances';
import { ResourceGames } from './ResourceGames';
import { periodText } from './resource-format';
import { remainingPercent, resourceReadings } from './resource-readings';
import { BackIcon, MineralsUsed } from './ResourceRows';
import './resources-board.css';
import './resources.css';

export type ResourcesContext = 'games' | 'admin';

const CONTEXTS = {
  games: { scope: 'All games', back: '/all' },
  admin: { scope: 'Admin · all players', back: '/admin' },
} as const;

/**
 * Resources opened from game select or from admin (#3050), ported from docs/design/ux-canvas/project/Resources.dc.html
 * (markup lines 17-165; ResourcesGames.dc.html and ResourcesAdmin.dc.html pick the context).
 */
export function ResourcesScreen({ context }: { context: ResourcesContext }) {
  const wide = useApprovedDesktopLayout();
  const navigate = useNavigate();
  const page = useRef<HTMLDivElement>(null);
  const { scope, back } = CONTEXTS[context];
  const goBack = useCallback(() => navigate(back), [navigate, back]);
  useControllerNavigation(page, false, goBack);
  const { data } = useEnergy();
  // Row shares are of this week's recorded use, so scale them by the weekly window only.
  const weekly = resourceReadings(data?.sources ?? [], 'minerals').filter((source) => periodText(source) === 'Weekly');
  const left = remainingPercent(weekly);
  return (
    <div ref={page} className={wide ? 'ogm-board rs-screen wide rs-desk' : 'ogm-board rs-screen'}>
      <div className="glows" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      {/* The board's .top, whose softened blur strip (glass.css :is(.top,.pinned-nav)::before) is the library's. */}
      <GlassPinnedNav className="top">
        <GlassBoardButton className="orb sm" aria-label="Back" onClick={goBack}>
          <BackIcon />
        </GlassBoardButton>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <h1 className="h1" style={{ fontSize: 26, lineHeight: '30px' }}>
            Resources
          </h1>
          <div className="sub" style={{ fontSize: 13 }}>
            {scope}
          </div>
        </div>
        <div className="sp" />
      </GlassPinnedNav>
      <MineralsUsed.Provider value={left === null ? null : 100 - left}>
        <div className="rs-body">
          <ResourceBalances admin={context === 'admin'} />
          <div className="rs-main">
            {context === 'games' ? <ResourceGames wide={wide} /> : <ResourceAdmin wide={wide} />}
          </div>
        </div>
      </MineralsUsed.Provider>
    </div>
  );
}
