import type { SaveSlot } from '@ogm/contracts/browser';

export const statusLabels = {
  ok: undefined,
  needs_migration: 'Updates on load',
  unsupported_old: 'Too old',
  incompatible_after_rollback: 'Newer version',
} satisfies Record<SaveSlot['status'], string | undefined>;

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const monthDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const yearMonthDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function SaveTime({ savedAt, now }: { savedAt: string; now: Date }) {
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const lastWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  let text: string;
  if (date >= today && date < tomorrow) text = `Today, ${clock.format(date)}`;
  else if (date >= yesterday && date < today) text = `Yesterday, ${clock.format(date)}`;
  else if (date >= lastWeek && date < today) text = `${weekday.format(date)}, ${clock.format(date)}`;
  else text = (date.getFullYear() === now.getFullYear() ? monthDay : yearMonthDay).format(date);
  return (
    <time dateTime={savedAt} title={date.toLocaleString()}>
      {text}
    </time>
  );
}

export function BuildLabel({ buildId, releaseVersion }: { buildId?: string; releaseVersion?: string }) {
  if (releaseVersion) {
    const version = releaseVersion.replace(/^v/u, '');
    const short = /^(\d+)\.0\.0$/u.exec(version)?.[1] ?? version;
    return <span title={`v${version}`}>v{short}</span>;
  }
  if (!buildId) return null;
  if (buildId.length <= 12) return buildId;
  return (
    <span title={buildId}>
      <span aria-hidden="true">…{buildId.slice(-8)}</span>
      <span className="sr">Build {buildId}</span>
    </span>
  );
}

export function RevisionLabel({
  buildId,
  releaseVersion,
  revision,
}: {
  buildId?: string;
  releaseVersion?: string;
  revision: number;
}) {
  return (
    <>
      {(buildId || releaseVersion) && (
        <>
          <BuildLabel buildId={buildId} releaseVersion={releaseVersion} /> ·{' '}
        </>
      )}
      revision {revision}
    </>
  );
}
