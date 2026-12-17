import { useState, type ReactNode } from 'react';
import { GlassBoardButton } from '../../components/glass';
import type { ResourceAsset, ResourcePlayer } from '@ogm/contracts/browser';
import { useResourceAdminContexts } from './api';
import { DrillHeading, ResourcesError, ResourceValues } from './ResourceRows';
import { GasSources, Sources } from './ResourceSources';

// Resources from admin (Resources.dc.html:97-160): players and asset uses with drill-down, and every source's meter.
type Tab = 'players' | 'assets' | 'sources';
const TABS: [Tab, string][] = [
  ['players', 'Players'],
  ['assets', 'Assets'],
  ['sources', 'Sources'],
];
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const svg = (children: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);
// The board's four asset icons (lines 115-118): picture, cube, microphone, sound wave.
const PICTURE = svg(
  <>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <circle cx="9" cy="10" r="2" />
    <path d="M21 16l-5-5-9 9" />
  </>,
);
const CUBE = svg(
  <>
    <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
    <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
  </>,
);
const MIC = svg(
  <>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </>,
);
const SOUND = svg(<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2" />);
const ASSET_ICONS: Record<string, ReactNode> = {
  images: PICTURE,
  video: PICTURE,
  models: CUBE,
  rigging: CUBE,
  voice: MIC,
  audio: SOUND,
};

export function ResourceAdmin({ wide }: { wide: boolean }) {
  const resources = useResourceAdminContexts();
  const [tab, setTab] = useState<Tab>('players');
  const [picked, setPicked] = useState<string>();
  const col = wide ? 'rs-col rows pane' : 'rs-col rows';
  if (resources.isPending) return <div className="sub">Loading…</div>;
  if (resources.isError) return <ResourcesError error={resources.error} />;
  const { players, assets } = resources.data;
  const ids = tab === 'players' ? players.map(({ id }) => id) : tab === 'assets' ? assets.map(({ kind }) => kind) : [];
  const drillId = ids.find((id) => id === picked) ?? (wide ? ids[0] : undefined);
  const player = tab === 'players' ? players.find(({ id }) => id === drillId) : undefined;
  const asset = tab === 'assets' ? assets.find(({ kind }) => kind === drillId) : undefined;
  const back = wide ? undefined : () => setPicked(undefined);
  return (
    <>
      {(wide || (!player && !asset)) && (
        <div className={col}>
          <div className="seg" role="group" aria-label="Breakdown">
            {TABS.map(([value, label]) => (
              <GlassBoardButton
                key={value}
                aria-pressed={tab === value}
                onClick={() => (setTab(value), setPicked(undefined))}
              >
                {label}
              </GlassBoardButton>
            ))}
          </div>
          {tab === 'players' &&
            players.map((row) => (
              <PlayerRow key={row.id} player={row} on={wide && row.id === drillId} onPick={setPicked} />
            ))}
          {tab === 'assets' &&
            assets.map((row) => (
              <AssetRow key={row.kind} asset={row} on={wide && row.kind === drillId} onPick={setPicked} />
            ))}
          {tab === 'sources' && <Sources gas={!wide} />}
          {tab !== 'sources' && ids.length === 0 && <div className="sub">Nothing used this period</div>}
        </div>
      )}
      {wide && tab === 'sources' && (
        <div className={col}>
          <GasSources />
        </div>
      )}
      {player && (
        <Drill title={player.name} cap="Games, this period" onBack={back} share={player}>
          {player.games.map((game) => (
            <DrillRow
              key={game.id}
              name={game.title}
              sub={count(game.active.length + game.previous.length, 'task')}
              share={game}
            />
          ))}
        </Drill>
      )}
      {asset && (
        <Drill title={asset.label} cap="Recent" onBack={back} share={asset} gasOnly>
          {asset.items.map((item) => (
            <DrillRow key={item.id} name={item.label} sub={item.detail} share={item} gasOnly />
          ))}
        </Drill>
      )}
    </>
  );
}

function PlayerRow({ player, on, onPick }: { player: ResourcePlayer; on: boolean; onPick(id: string): void }) {
  const tasks = player.games.reduce((total, game) => total + game.active.length + game.previous.length, 0);
  return (
    <GlassBoardButton className={on ? 'row on' : 'row'} onClick={() => onPick(player.id)}>
      <span className="rs-ini">{[...player.name.trim()][0]?.toLocaleUpperCase()}</span>
      <div className="grow">
        <div className="t">{player.name}</div>
        <div className="s">{`${count(player.games.length, 'game')} · ${count(tasks, 'task')}`}</div>
      </div>
      <ResourceValues share={player} />
    </GlassBoardButton>
  );
}

function AssetRow({ asset, on, onPick }: { asset: ResourceAsset; on: boolean; onPick(id: string): void }) {
  return (
    <GlassBoardButton className={on ? 'row on' : 'row'} onClick={() => onPick(asset.kind)}>
      <span className="rs-kind">{ASSET_ICONS[asset.kind] ?? PICTURE}</span>
      <div className="grow">
        <div className="t">{asset.label}</div>
        {/* Every asset use is booked in the fal ledger. */}
        <div className="s">{`${asset.count} made · fal`}</div>
      </div>
      <ResourceValues share={asset} minerals={false} />
    </GlassBoardButton>
  );
}

function Drill({
  title,
  cap,
  onBack,
  share,
  gasOnly = false,
  children,
}: {
  title: string;
  cap: string;
  onBack?: () => void;
  share: ResourcePlayer | ResourceAsset;
  gasOnly?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={onBack ? 'rs-col rows' : 'rs-col rows pane'} role="region" aria-label={title}>
      <DrillHeading title={title} backLabel="Back to the list" onBack={onBack}>
        <ResourceValues share={share} minerals={!gasOnly} stacked={false} />
      </DrillHeading>
      <div className="sec">
        <div className="cap">{cap}</div>
        {children}
      </div>
    </div>
  );
}

function DrillRow({
  name,
  sub,
  share,
  gasOnly = false,
}: {
  name: string;
  sub?: string;
  share: ResourcePlayer['games'][number] | ResourceAsset['items'][number];
  gasOnly?: boolean;
}) {
  return (
    <div className="row">
      <div className="grow">
        <div className="t">{name}</div>
        <div className="s">{sub}</div>
      </div>
      <ResourceValues share={share} minerals={!gasOnly} dimEmpty />
    </div>
  );
}
