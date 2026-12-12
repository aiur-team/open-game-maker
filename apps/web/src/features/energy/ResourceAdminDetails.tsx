import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { EnergyResource, ResourceAdminContexts } from '@ogm/contracts/browser';
import { Icon } from '../../components/Icon';
import {
  CatalogueIcon,
  GlassOrb,
  GlassPane,
  GlassProgress,
  GlassSegmented,
  GlassWorkCard,
} from '../../components/glass';
import { ApiError } from '../../lib/api/client';
import { AdminError } from '../../routes/admin/AdminError';
import { ageText, amount, basisText } from './EnergyAdmin';
import { useEnergyAdmin } from './api';
import { resetDate } from './ResourceBalances';
import { GameWork, ResourceAmount, ResourceDisclosure, Share, useWideResourcesLayout } from './ResourceWork';
import './resource-admin.css';

const tabs = [
  { value: 'players', label: 'Players' },
  { value: 'assets', label: 'Assets' },
  { value: 'sources', label: 'Sources' },
] as const;
type Tab = (typeof tabs)[number]['value'];
type AdminPanelProps = { desktop: boolean; children: ReactNode };
type SourceKind = 'minerals' | 'gas';
type SourceRow = { id: string; label: string; left: number | null; note: string };

function AdminPanel({ desktop, children }: AdminPanelProps) {
  return desktop ? (
    <GlassPane className="resource-admin-panel resource-admin-pane">{children}</GlassPane>
  ) : (
    <div className="resource-admin-panel">{children}</div>
  );
}

function countLabel(count: number, noun: string) {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

function playerTaskCount(games: ResourceAdminContexts['players'][number]['games']) {
  return games.reduce((total, game) => total + game.active.length + game.previous.length, 0);
}

function assetIcon(kind: string) {
  if (kind === 'images')
    return (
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
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <circle cx="9" cy="10" r="2" />
        <path d="M21 16l-5-5-9 9" />
      </svg>
    );
  if (kind === 'models' || kind === 'model' || kind === 'rigging') return <CatalogueIcon name="model" size={20} />;
  if (kind === 'video') return <CatalogueIcon name="animation" size={20} />;
  return <CatalogueIcon name={kind === 'audio' ? 'audio' : 'pack'} size={20} />;
}

function sourceNote(resource: EnergyResource) {
  const knownAmount = resource.used !== null && resource.limit !== null && resource.unit !== 'percent';
  const values = knownAmount
    ? `${amount(resource.used, resource.unit)} of ${amount(resource.limit, resource.unit)}${resource.unit === 'characters' ? ' characters' : ''}`
    : null;
  const period = /\/(seven_day|weekly)$/u.test(resource.id)
    ? 'Weekly'
    : /\/(five_hour|five_hours)$/u.test(resource.id)
      ? '5-hour'
      : null;
  return [
    values,
    resource.resetsAt && `Resets ${resetDate(resource.resetsAt)}`,
    period,
    resource.projectedPercent != null ? 'projected' : resource.basis === 'reported' ? 'measured' : basisText(resource),
    resource.freshness === 'stale' && `Stale ${ageText(resource.ageMs)}`.trim(),
  ]
    .filter(Boolean)
    .join(' · ');
}

function sourceRow(resource: EnergyResource): SourceRow {
  const label =
    resource.provider === 'codex' || resource.provider === 'claude'
      ? resource.label.replace(/^claude|^codex/u, (provider) => provider[0]!.toUpperCase() + provider.slice(1))
      : resource.label;
  const left =
    resource.freshness === 'fresh' && resource.left !== null && resource.limit !== null
      ? resource.limit > 0
        ? Math.round((100 * resource.left) / resource.limit)
        : 0
      : null;
  return { id: resource.id, label, left, note: sourceNote(resource) };
}

function SourceMeter({ row: { label, left, note }, kind }: { row: SourceRow; kind: SourceKind }) {
  return (
    <div className="ogm-glass-meter ogm-meter-source resource-admin-source">
      <div className="ogm-meter-heading resource-admin-source-heading">
        <span>{label}</span>
        <strong>{left === null ? 'Unknown' : `${left}% left`}</strong>
      </div>
      <GlassProgress
        tone={kind}
        label={`${label} remaining`}
        aria-hidden={left === null || undefined}
        aria-valuetext={left === null ? undefined : `${left}% left`}
        value={left ?? 0}
      />
      <small className="ogm-meter-detail">{note}</small>
    </div>
  );
}

function SourceGroup({ kind, rows }: { kind: SourceKind; rows: SourceRow[] }) {
  const title = kind === 'minerals' ? 'Minerals' : 'Gas';
  return (
    <section className="resource-admin-panel resource-admin-sources" aria-label={`${title} sources`}>
      <h2 className="resource-admin-cap">{title}</h2>
      {rows.length ? rows.map((row) => <SourceMeter key={row.id} row={row} kind={kind} />) : <p>No source readings</p>}
    </section>
  );
}

function Sources({
  desktop,
  navigation,
  codingSources,
}: { desktop: boolean; navigation: ReactNode } & Pick<ResourceAdminContexts, 'codingSources'>) {
  const admin = useEnergyAdmin({ poll: true });
  const lostAccess = admin.error instanceof ApiError && [401, 403, 404].includes(admin.error.status);
  const data = lostAccess ? undefined : admin.data;
  const resources = data?.resources ?? [];
  const observed = (codingSources ?? []).map(({ id, label, usedPercent, resetsAt, period, basis }) => ({
    id,
    label,
    left: usedPercent === null ? null : Math.round(100 - usedPercent),
    note: [resetsAt && `Resets ${resetDate(resetsAt)}`, period, basis === 'reported' ? 'measured' : basis]
      .filter(Boolean)
      .join(' · '),
  }));
  const observedIds = new Set(observed.map(({ id }) => id));
  const otherCoding = resources
    .filter(
      ({ id, kind, provider }) =>
        !observedIds.has(id) && kind === 'subscription_window' && (provider === 'claude' || provider === 'codex'),
    )
    .map(sourceRow);
  const fal = resources.find(({ id }) => id === 'fal/ledger') ?? resources.find(({ id }) => id === 'fal/balance');
  const voice = resources.find(({ id }) => id === 'elevenlabs/characters');
  const paid = [fal, voice].filter((item) => item !== undefined);
  const paidContent = !lostAccess && (
    <>
      {data && <SourceGroup kind="gas" rows={paid.map(sourceRow)} />}
      <Link to="/admin/energy/sources" className="ogm-glass-row settings-row">
        Limits and usage history
      </Link>
    </>
  );
  return (
    <>
      <AdminPanel desktop={desktop}>
        {navigation}
        {lostAccess ? (
          <AdminError errors={[admin.error]} />
        ) : (
          <>
            {admin.isPending && <p>Loading…</p>}
            {admin.isLoadingError && <p role="alert">Additional source readings unavailable</p>}
            {data && admin.isRefetchError && (
              <small role="status" className="resource-share-note">
                Showing the last source readings
              </small>
            )}
            {(data || observed.length > 0) && <SourceGroup kind="minerals" rows={[...observed, ...otherCoding]} />}
          </>
        )}
        {!desktop && paidContent}
      </AdminPanel>
      {desktop && paidContent && <AdminPanel desktop>{paidContent}</AdminPanel>}
    </>
  );
}

export function ResourceAdminDetails({
  players,
  assets,
  codingSources,
  unassigned,
}: Pick<ResourceAdminContexts, 'players' | 'assets' | 'codingSources'> & { unassigned: ReactNode }) {
  const desktop = useWideResourcesLayout();
  const [tab, setTab] = useState<Tab>('players');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const listId = useId();
  const back = useRef<HTMLButtonElement>(null);
  const restoreId = useRef<string | null>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const restoreTabFocus = useRef(false);
  const player =
    tab === 'players' ? (players.find(({ id }) => id === selectedId) ?? (desktop ? players[0] : undefined)) : undefined;
  const asset =
    tab === 'assets'
      ? (assets.find(({ kind }) => kind === selectedId) ?? (desktop ? assets[0] : undefined))
      : undefined;
  const drillOpen = Boolean(player || asset);
  useEffect(() => {
    if (!desktop && drillOpen) back.current?.focus();
    if (!drillOpen && restoreId.current !== null) {
      document.getElementById(`${listId}-${restoreId.current}`)?.querySelector('button')?.focus();
      restoreId.current = null;
    }
  }, [desktop, drillOpen, listId]);
  useLayoutEffect(() => {
    if (!restoreTabFocus.current) return;
    restoreTabFocus.current = false;
    tabList.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
  }, [tab]);
  const navigation = (
    <div ref={tabList}>
      <GlassSegmented
        label="Resource breakdown"
        options={tabs}
        value={tab}
        onValueChange={(value) => {
          const movesTabList = (tab === 'sources') !== (value === 'sources');
          restoreTabFocus.current = movesTabList && Boolean(tabList.current?.contains(document.activeElement));
          setTab(value as Tab);
          setSelectedId(null);
        }}
      />
    </div>
  );
  return (
    <div className="resource-admin-columns">
      {tab === 'sources' ? (
        <Sources desktop={desktop} navigation={navigation} codingSources={codingSources} />
      ) : (
        <>
          {(desktop || !drillOpen) && (
            <AdminPanel desktop={desktop}>
              {navigation}
              {tab === 'players' ? (
                <>
                  {players.length ? (
                    <ul className="resource-admin-list" aria-label="Players">
                      {players.map((item) => (
                        <li key={item.id} id={`${listId}-${item.id}`}>
                          <GlassWorkCard
                            title={item.name}
                            detail={`${countLabel(item.games.length, 'game')} · ${countLabel(playerTaskCount(item.games), 'task')}`}
                            leading={
                              <span className="ogm-work-card-leading-initials" aria-hidden="true">
                                {Array.from(item.name.trim())[0]?.toUpperCase()}
                              </span>
                            }
                            metrics={<Share {...item} />}
                            selected={item.id === player?.id}
                            onSelect={() => setSelectedId(item.id)}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No player usage recorded</p>
                  )}
                  {unassigned}
                </>
              ) : assets.length ? (
                <ul className="resource-admin-list" aria-label="Assets">
                  {assets.map((item) => (
                    <li key={item.kind} id={`${listId}-${item.kind}`}>
                      <GlassWorkCard
                        title={item.label}
                        detail={`${countLabel(item.count, 'use')} · fal`}
                        leading={
                          <span className="ogm-work-card-leading-kind" aria-hidden="true">
                            {assetIcon(item.kind)}
                          </span>
                        }
                        metrics={<ResourceAmount resource="gas" value={item.gasPercent} />}
                        selected={item.kind === asset?.kind}
                        onSelect={() => setSelectedId(item.kind)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No generated asset usage recorded</p>
              )}
            </AdminPanel>
          )}
          {drillOpen && (
            <AdminPanel desktop={desktop}>
              <div className="resource-admin-heading">
                {!desktop && (
                  <GlassOrb
                    ref={back}
                    size="sm"
                    aria-label="Back to the list"
                    data-resource-back
                    onClick={() => {
                      restoreId.current = selectedId;
                      setSelectedId(null);
                    }}
                  >
                    <Icon name="caretLeft" />
                  </GlassOrb>
                )}
                <h2>{player?.name ?? asset?.label}</h2>
                <div className="resource-admin-heading-shares">
                  {player && <Share {...player} />}
                  {asset && <ResourceAmount resource="gas" value={asset.gasPercent} />}
                </div>
              </div>
              {player && (
                <section className="resource-admin-panel" aria-label="Games, this period">
                  <h3 className="resource-admin-cap">Games, this period</h3>
                  {player.games.length ? (
                    <ul className="resource-admin-list" aria-label="Games">
                      {player.games.map((game) => (
                        <li key={game.id}>
                          <ResourceDisclosure
                            title={game.title}
                            detail={countLabel(game.active.length + game.previous.length, 'task')}
                            metrics={<Share {...game} />}
                          >
                            <GameWork game={game} />
                          </ResourceDisclosure>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No games with resource activity</p>
                  )}
                </section>
              )}
              {asset && (
                <section className="resource-admin-panel" aria-label="Recent asset uses">
                  <h3 className="resource-admin-cap">Recent</h3>
                  <ul className="resource-admin-list" aria-label={asset.label}>
                    {asset.items.map((item) => (
                      <li key={item.id}>
                        <GlassWorkCard
                          title={item.label}
                          detail={item.detail}
                          metrics={<ResourceAmount resource="gas" value={item.gasPercent} />}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </AdminPanel>
          )}
        </>
      )}
    </div>
  );
}
