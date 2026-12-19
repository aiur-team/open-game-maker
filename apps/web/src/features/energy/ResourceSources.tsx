import type { EnergyResource } from '@ogm/contracts/browser';
import { useEnergyAdmin } from './api';
import { amount } from './EnergyAdmin';
import { periodText, resetText } from './resource-format';
import { ResourcesError } from './ResourceRows';

// Admin Sources (Resources.dc.html:121-150): every provider allowance behind the two cards. On a phone Gas follows
// Minerals in one list; wide screens show Gas in the second column.
export function Sources({ gas }: { gas: boolean }) {
  const admin = useEnergyAdmin();
  if (admin.isPending) return <div className="sub">Loading…</div>;
  if (admin.isError) return <ResourcesError error={admin.error} />;
  const coding = admin.data.resources.filter(({ serves }) => serves.includes('coding'));
  return (
    <div className="rs-src">
      <div className="cap" style={{ padding: '0 6px' }}>
        Minerals
      </div>
      {coding.map((source) => (
        <Meter key={`${source.id}:${source.account}`} source={source} tone="min" />
      ))}
      {gas && <GasMeters resources={admin.data.resources} capPadding="8px 6px 0" />}
    </div>
  );
}

export function GasSources() {
  const admin = useEnergyAdmin();
  if (!admin.data) return null;
  return (
    <div className="rs-src">
      <GasMeters resources={admin.data.resources} capPadding="0 6px" />
    </div>
  );
}

function GasMeters({ resources, capPadding }: { resources: EnergyResource[]; capPadding: string }) {
  const paid = resources.filter(({ serves }) => serves.includes('images') || serves.includes('voice'));
  return (
    <>
      <div className="cap" style={{ padding: capPadding }}>
        Gas
      </div>
      {paid.map((source) => (
        <Meter key={`${source.id}:${source.account}`} source={source} tone="gas" />
      ))}
    </>
  );
}

function Meter({ source, tone }: { source: EnergyResource; tone: 'min' | 'gas' }) {
  const left =
    source.left !== null && source.limit
      ? Math.round((Math.min(source.left, source.limit) / source.limit) * 100)
      : null;
  const note = sourceNote(source);
  const label = source.account ? `${source.label} · ${source.account}` : source.label;
  return (
    <div className="meter">
      <div className="hd">
        {label}
        <b>{left === null ? '—' : `${left}% left`}</b>
      </div>
      <div className={`bar ${tone}`}>
        <b style={{ width: `${left ?? 0}%` }} />
      </div>
      <div className="r">{note}</div>
    </div>
  );
}

// The board's note line: "Resets Thu 17 Dec, 09:00 · weekly · measured", "$3.00 of $5.00 · resets Fri 1 Jan · ledger".
function sourceNote(source: EnergyResource): string {
  const unit = source.unit === 'characters' || source.unit === 'credits' ? ` ${source.unit}` : '';
  // Percent windows say how they are known; a provider's own counts need no word, unless they are estimates.
  const reported = source.unit === 'percent' ? 'measured' : null;
  const how = source.origin === 'ogm.ledger' ? 'ledger' : source.basis === 'reported' ? reported : source.basis;
  const note = [
    source.unit === 'percent' || source.limit === null
      ? null
      : `${amount(source.used, source.unit)} of ${amount(source.limit, source.unit)}${unit}`,
    source.resetsAt ? `resets ${resetText(source.resetsAt)}` : null,
    periodText(source)?.toLowerCase(),
    how,
  ]
    .filter(Boolean)
    .join(' · ');
  return note.charAt(0).toUpperCase() + note.slice(1);
}
