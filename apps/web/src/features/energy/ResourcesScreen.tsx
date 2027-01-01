import { useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useApprovedDesktopLayout } from '../../app/StudioChrome';
import { GlassBoardButton, GlassPinnedNav } from '../../components/glass';
import { useControllerNavigation } from '../../lib/input/controller-navigation';
import { useEnergy } from './api';
import { ResourceAdmin } from './ResourceAdmin';
import { ResourceBalances } from './ResourceBalances';
import { ResourceGames, ResourceGameWork } from './ResourceGames';
import { periodText } from './resource-format';
import { remainingPercent, resourceReadings } from './resource-readings';
import { BackIcon, MineralsUsed } from './ResourceRows';
import './resources-board.css';
import './resources.css';

/** Who used what this period, inside Settings > Budget: my games, or every player, asset kind and source. */
export function ResourceShares({ of }: { of: 'my-games' | 'everyone' }) {
  const wide = useApprovedDesktopLayout();
  const used = useMineralsUsed();
  return (
    <MineralsUsed.Provider value={used}>
      <div className={wide ? 'ogm-board rs-inline rs-desk' : 'ogm-board rs-inline'}>
        <div className="rs-main">
          {of === 'everyone' ? <ResourceAdmin wide={wide} /> : <ResourceGames wide={wide} />}
        </div>
      </div>
    </MineralsUsed.Provider>
  );
}

// Row shares are of this week's recorded use, so scale them by the weekly window only.
function useMineralsUsed() {
  const { data } = useEnergy();
  const weekly = resourceReadings(data?.sources ?? [], 'minerals').filter((source) => periodText(source) === 'Weekly');
  const left = remainingPercent(weekly);
  return left === null ? null : 100 - left;
}

/**
 * Resources of one game, opened from its editor (#3013), ported from docs/design/ux-canvas/project/Resources.dc.html
 * (markup lines 17-60).
 */
export function ResourcesScreen({ game, back }: { game: { id: string; title?: string }; back: string }) {
  const wide = useApprovedDesktopLayout();
  const navigate = useNavigate();
  const page = useRef<HTMLDivElement>(null);
  const goBack = useCallback(() => navigate(back), [navigate, back]);
  useControllerNavigation(page, false, goBack);
  const used = useMineralsUsed();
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
            {game.title}
          </div>
        </div>
        <div className="sp" />
      </GlassPinnedNav>
      <MineralsUsed.Provider value={used}>
        <div className="rs-body">
          <ResourceBalances />
          <div className="rs-main">
            <ResourceGameWork gameId={game.id} wide={wide} />
          </div>
        </div>
      </MineralsUsed.Provider>
    </div>
  );
}
