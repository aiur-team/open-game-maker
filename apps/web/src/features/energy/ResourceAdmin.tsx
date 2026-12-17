import { useState } from 'react';
import type { EnergyResource, ResourceAsset, ResourcePlayer } from '@ogm/contracts/browser';
import { Icon } from '../../components/Icon';
import { GlassPane, GlassProgress, GlassSegmented, GlassWorkCard } from '../../components/glass';
import { useEnergyAdmin, useResourceAdminContexts } from './api';
import { amount } from './EnergyAdmin';
import { resetText } from './resource-format';
import { DrillHeading, ResourcesError, ResourceValues } from './ResourceRows';

type Tab = 'players' | 'assets' | 'sources';
const TABS = [
  { value: 'players', label: 'Players' },
  { value: 'assets', label: 'Assets' },
  { value: 'sources', label: 'Sources' },
] as const;
const ASSET_ICONS: Record<string, string> = {
  images: 'picture',
  models: 'lowpoly',
  rigging: 'person',
  video: 'play',
  audio: 'volume',
};
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Resources from admin (#3050): usage by player and by asset use, with drill-down, and every source's meter. */
export function ResourceAdmin({ wide }: { wide: boolean }) {
  const resources = useResourceAdminContexts();
  const [tab, setTab] = useState<Tab>('players');
  const [picked, setPicked] = useState<string>();
  if (resources.isPending) return <p className="resources-empty">Loading…</p>;
  if (resources.isError) return <ResourcesError error={resources.error} />;
  const { players, assets } = resources.data;
  const rows = tab === 'players' ? players.map(({ id }) => id) : assets.map(({ kind }) => kind);
  const drillId = rows.find((id) => id === picked) ?? (wide && tab !== 'sources' ? rows[0] : undefined);
  const player = tab === 'players' ? players.find(({ id }) => id === drillId) : undefined;
  const asset = tab === 'assets' ? assets.find(({ kind }) => kind === drillId) : undefined;
  const back = wide ? undefined : () => setPicked(undefined);
  const showList = wide || (!player && !asset);
  return (
    <div className="resources-main">
      {showList && (
        <div className="resources-col">
          <GlassSegmented
            label="Breakdown"
            value={tab}
            options={TABS}
            block
            onValueChange={(value) => {
              setTab(value as Tab);
              setPicked(undefined);
            }}
          />
          <div className="ogm-work-card-list">
            {tab === 'players' &&
              players.map((row) => (
                <PlayerRow key={row.id} player={row} selected={wide && row.id === drillId} onSelect={setPicked} />
              ))}
            {tab === 'assets' &&
              assets.map((row) => (
                <AssetRow key={row.kind} asset={row} selected={wide && row.kind === drillId} onSelect={setPicked} />
              ))}
          </div>
          {tab === 'sources' && <Sources />}
          {tab !== 'sources' && rows.length === 0 && <p className="resources-empty">Nothing used this period</p>}
        </div>
      )}
      {player && <PlayerGames key={player.id} player={player} onBack={back} />}
      {asset && <AssetUses key={asset.kind} asset={asset} onBack={back} />}
    </div>
  );
}

function PlayerRow({
  player,
  selected,
  onSelect,
}: {
  player: ResourcePlayer;
  selected: boolean;
  onSelect(id: string): void;
}) {
  const tasks = player.games.reduce((total, game) => total + game.active.length + game.previous.length, 0);
  return (
    <GlassWorkCard
      title={player.name}
      detail={`${count(player.games.length, 'game')} · ${count(tasks, 'task')}`}
      leading={<span className="resources-initial">{[...player.name.trim()][0]?.toLocaleUpperCase()}</span>}
      selected={selected}
      metrics={<ResourceValues share={player} />}
      onSelect={() => onSelect(player.id)}
    />
  );
}

function AssetRow({
  asset,
  selected,
  onSelect,
}: {
  asset: ResourceAsset;
  selected: boolean;
  onSelect(id: string): void;
}) {
  return (
    <GlassWorkCard
      title={asset.label}
      detail={`${asset.count} made`}
      leading={
        <span className="resources-kind">
          <Icon name={ASSET_ICONS[asset.kind] ?? 'layers'} />
        </span>
      }
      selected={selected}
      metrics={<ResourceValues share={asset} minerals={false} />}
      onSelect={() => onSelect(asset.kind)}
    />
  );
}

function PlayerGames({ player, onBack }: { player: ResourcePlayer; onBack?: () => void }) {
  return (
    <div className="resources-col" role="region" aria-label={player.name}>
      <DrillHeading title={player.name} backLabel="Back to the list" onBack={onBack}>
        <ResourceValues share={player} />
      </DrillHeading>
      <h3 className="resources-cap">Games, this period</h3>
      <div className="ogm-work-card-list">
        {player.games.map((game) => (
          <GlassWorkCard
            key={game.id}
            title={game.title}
            detail={count(game.active.length + game.previous.length, 'task')}
            metrics={<ResourceValues share={game} />}
          />
        ))}
      </div>
    </div>
  );
}

function AssetUses({ asset, onBack }: { asset: ResourceAsset; onBack?: () => void }) {
  return (
    <div className="resources-col" role="region" aria-label={asset.label}>
      <DrillHeading title={asset.label} backLabel="Back to the list" onBack={onBack}>
        <ResourceValues share={asset} minerals={false} />
      </DrillHeading>
      <h3 className="resources-cap">Recent</h3>
      <div className="ogm-work-card-list">
        {asset.items.map((item) => (
          <GlassWorkCard
            key={item.id}
            title={item.label}
            detail={item.detail}
            metrics={<ResourceValues share={item} minerals={false} />}
          />
        ))}
      </div>
    </div>
  );
}

// Each provider allowance behind the two cards, from the admin energy view.
function Sources() {
  const admin = useEnergyAdmin();
  if (admin.isPending) return <p className="resources-empty">Loading…</p>;
  if (admin.isError) return <ResourcesError error={admin.error} />;
  const coding = admin.data.resources.filter(({ serves }) => serves.includes('coding'));
  const paid = admin.data.resources.filter(({ serves }) => serves.includes('images') || serves.includes('voice'));
  return (
    <div className="resources-sources">
      <h3 className="resources-cap">Minerals</h3>
      {coding.map((source) => (
        <Source key={source.id} source={source} tone="minerals" />
      ))}
      <h3 className="resources-cap">Gas</h3>
      {paid.map((source) => (
        <Source key={source.id} source={source} tone="gas" />
      ))}
    </div>
  );
}

function Source({ source, tone }: { source: EnergyResource; tone: 'minerals' | 'gas' }) {
  const left =
    source.left !== null && source.limit
      ? Math.round((Math.min(source.left, source.limit) / source.limit) * 100)
      : null;
  const note = [
    source.unit === 'percent' || source.limit === null
      ? null
      : `${amount(source.used, source.unit)} of ${amount(source.limit, source.unit)}`,
    source.resetsAt ? `resets ${resetText(source.resetsAt)}` : null,
    source.basis,
  ]
    .filter(Boolean)
    .join(' · ');
  const label = source.account ? `${source.label} · ${source.account}` : source.label;
  return (
    <GlassPane className="resources-source">
      <span className="resources-source-head">
        {label}
        <strong>{left === null ? 'Unknown' : `${left}% left`}</strong>
      </span>
      {left !== null && <GlassProgress label={`${label} remaining`} value={left} tone={tone} />}
      <small>{note}</small>
    </GlassPane>
  );
}
