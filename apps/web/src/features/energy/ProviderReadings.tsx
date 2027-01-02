import type { EnergyResource } from '@ogm/contracts/browser';
import { GlassProgress, GlassRow } from '../../components/glass';
import type { ProviderId } from '../../routes/admin/costs/costs';
import { useEnergyAdmin, useResourceAdminContexts } from './api';
import { EnergyHistory } from './EnergyHistory';
import { amount, periodText, resetText, shareText } from './resource-format';
import './provider-readings.css';

/** Whose readings tell about a line of the costs. Every asset that is counted was made at fal. */
const OF: Partial<Record<ProviderId, { from: string[]; makes?: boolean }>> = {
  agents: { from: ['claude', 'codex', 'aiur'] },
  openrouter: { from: ['openrouter'] },
  elevenlabs: { from: ['elevenlabs'] },
  netlify: { from: ['netlify'] },
  images: { from: ['fal'], makes: true },
};
const MONTH_MS = 30 * 86_400_000;

/** In a provider's sheet: what is left there now and over the last 30 days, and what it made this period. */
export function ProviderReadings({ id }: { id: ProviderId }) {
  const about = OF[id];
  const energy = useEnergyAdmin(about !== undefined);
  const makes = about?.makes === true;
  const assets = useResourceAdminContexts(makes).data?.assets;
  // Another sheet may have loaded them already.
  const made = (makes && assets) || [];
  const sources = energy.data?.resources.filter(({ provider }) => about?.from.includes(provider)) ?? [];
  const now = Date.now();
  return (
    <>
      {energy.isError && <p role="alert">What is left could not be read.</p>}
      {sources.length > 0 && (
        <section className="settings-section" aria-label="Left now">
          <h3 className="settings-cap">Left now</h3>
          <div className="settings-group">
            {sources.map((source) => (
              <Reading
                key={`${source.id}:${source.account}`}
                source={source}
                points={energy.data?.history
                  .find((each) => each.id === source.id)
                  ?.points.filter(({ at }) => Date.parse(at) >= now - MONTH_MS)}
                now={now}
              />
            ))}
          </div>
        </section>
      )}
      {made.map((asset) => (
        <section key={asset.kind} className="settings-section" aria-label={asset.label}>
          <h3 className="settings-cap">{`${asset.label} · ${asset.count} made`}</h3>
          <div className="settings-group">
            {asset.items.map((item) => (
              <GlassRow key={item.id} className="settings-row">
                <span className="settings-grow">
                  {item.label}
                  {item.detail && <small>{item.detail}</small>}
                </span>
                <span className="resource-amount">{shareText(item.gasPercent)}</span>
              </GlassRow>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function Reading({
  source,
  points = [],
  now,
}: {
  source: EnergyResource;
  points?: Parameters<typeof EnergyHistory>[0]['points'];
  now: number;
}) {
  const { used, limit, unit, basis, freshness } = source;
  // An old reading is no figure of now, and an unread one is never 0.
  const left =
    source.left === null || !limit || freshness !== 'fresh'
      ? null
      : Math.round((Math.min(source.left, limit) / limit) * 100);
  const name = source.account ? `${source.label} · ${source.account}` : source.label;
  const counted = unit === 'characters' || unit === 'credits' ? ` ${unit}` : '';
  const figure =
    unit === 'percent'
      ? null
      : limit === null
        ? used !== null && `${amount(used, unit)}${counted} used`
        : `${amount(used, unit)} of ${amount(limit, unit)}${counted}`;
  const note = [
    figure,
    source.resetsAt && `Resets ${resetText(source.resetsAt)}`,
    periodText(source),
    basis === 'estimate' && 'Estimate',
    freshness === 'stale' && 'Old reading',
  ]
    .filter(Boolean)
    .join(' · ');
  const balance = left === null && source.left !== null && freshness === 'fresh';
  return (
    <GlassRow className="settings-row">
      <span className="settings-grow">
        {name}
        {note && <small>{note}</small>}
        {left !== null && <GlassProgress as="span" label={`${name} left`} tone="minerals" value={left} />}
        {points.some((point) => point.left !== null) && (
          <EnergyHistory points={points} from={now - MONTH_MS} to={now} />
        )}
      </span>
      <span className="resource-amount">
        {left !== null
          ? `${left}%`
          : balance
            ? amount(source.left, unit)
            : limit === null && used !== null
              ? ''
              : 'Unknown'}
      </span>
    </GlassRow>
  );
}
