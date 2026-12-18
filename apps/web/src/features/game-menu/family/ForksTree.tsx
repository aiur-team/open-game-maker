import { GlassButton, GlassMenuItem, GlassPane, GlassStatus } from '../../../components/glass';
import type { ForkHistory, ForkNode } from './forks-types';
import './forks-tool.css';

type Row = { type: 'release'; release: ForkHistory } | { type: 'fork'; fork: ForkNode };
const rowY = (index: number) => index * 64 + 32;

function treeRows(history: ForkHistory[], forks: ForkNode[]): Row[] {
  const rows: Row[] = [];
  const above = new Map<number, ForkNode[]>();
  const loose: ForkNode[] = [];
  for (const fork of forks) {
    const base = history.findIndex((release) => release.id === fork.baseReleaseId);
    if (base < 0) {
      loose.push(fork);
      continue;
    }
    // Board: an unmerged fork n versions ahead sits n - 1 releases above its base (Night Mode, v8 + 2, above v9).
    const ahead = fork.status === 'merged' ? 1 : Math.max(1, fork.versionsAhead ?? 1);
    const index = Math.max(0, base - (ahead - 1));
    above.set(index, [...(above.get(index) ?? []), fork]);
  }
  history.forEach((release, index) => {
    for (const fork of above.get(index) ?? []) rows.push({ type: 'fork', fork });
    rows.push({ type: 'release', release });
  });
  for (const fork of loose) rows.push({ type: 'fork', fork });
  return rows;
}

function ForkLines({ rows }: { rows: Row[] }) {
  const releases = new Map(
    rows.flatMap((row, index) => (row.type === 'release' ? [[row.release.id, rowY(index)] as const] : [])),
  );
  const main = [...releases.values()];
  return (
    <svg className="fork-tree-lines" width="100" height={rows.length * 64} aria-hidden="true">
      {main.length > 1 && <path d={`M40 ${main[0]} V${main[main.length - 1]}`} stroke="var(--m-ink-2)" />}
      {rows.map((row, index) => {
        const y = rowY(index);
        if (row.type === 'release')
          return (
            <circle
              key={row.release.id}
              cx="40"
              cy={y}
              r={row.release.live ? 8 : 6}
              fill={row.release.live ? 'var(--ogm-role-go)' : 'var(--m-ink)'}
            />
          );
        const base = row.fork.baseReleaseId ? releases.get(row.fork.baseReleaseId) : undefined;
        const merged = row.fork.mergedIntoReleaseId ? releases.get(row.fork.mergedIntoReleaseId) : undefined;
        const color =
          row.fork.status === 'merged'
            ? 'var(--ogm-role-agents)'
            : row.fork.status === 'offered'
              ? 'var(--ogm-role-needs-you)'
              : 'var(--ogm-role-working)';
        return (
          <g
            key={row.fork.id}
            data-fork-id={row.fork.id}
            data-base-release-id={row.fork.baseReleaseId ?? undefined}
            data-merged-release-id={row.fork.mergedIntoReleaseId ?? undefined}
          >
            {base !== undefined && (
              <path d={`M40 ${base}C40 ${base - 19} 82 ${base - 14} 82 ${base - 32}V${y}`} stroke={color} />
            )}
            {merged !== undefined && <path d={`M82 ${y}C82 ${y - 18} 40 ${merged + 52} 40 ${merged}`} stroke={color} />}
            <circle cx="82" cy={y} r="7" fill={color} />
          </g>
        );
      })}
    </svg>
  );
}

export function ForksTree({
  history,
  forks,
  onSelect,
  onFork,
  forking,
}: {
  history: ForkHistory[];
  forks: ForkNode[];
  onSelect(fork: ForkNode): void;
  onFork?(): void;
  forking?: boolean;
}) {
  if (!forks.length)
    return (
      <GlassPane strong className="fd-state">
        <div className="ogm-glass-orb ogm-tone-glass ogm-size-md orb" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width="22"
            height="22"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="6" cy="5" r="2" />
            <circle cx="18" cy="5" r="2" />
            <circle cx="12" cy="19" r="2" />
            <path d="M6 7v2a4 4 0 0 0 4 4h4a4 4 0 0 0 4-4V7M12 13v4" />
          </svg>
        </div>
        <h2>No forks yet</h2>
        <p>{onFork ? 'Fork this game to make your own version.' : 'No forks have been shared yet.'}</p>
        {onFork && (
          <GlassButton tone="create" className="btn" block disabled={forking} onClick={onFork}>
            {forking ? 'Creating fork…' : 'Fork this game'}
          </GlassButton>
        )}
      </GlassPane>
    );
  const rows = treeRows(history, forks);
  return (
    <div className="fork-tree" role="list" aria-label="Fork version history">
      <ForkLines rows={rows} />
      {rows.map((row) =>
        row.type === 'release' ? (
          <div className="fork-tree-row" role="listitem" key={row.release.id} data-release-id={row.release.id}>
            <div>
              <strong>v{row.release.version}</strong> {row.release.live && <GlassStatus tone="done">Live</GlassStatus>}
              {row.release.summary && <small>{row.release.summary}</small>}
            </div>
          </div>
        ) : (
          <div className="fork-tree-row" role="listitem" key={row.fork.id}>
            <GlassMenuItem card={{}} onClick={() => onSelect(row.fork)}>
              <span className="mf-grow">
                <strong>{row.fork.title}</strong>{' '}
                <GlassStatus
                  tone={row.fork.status === 'merged' ? 'soon' : row.fork.status === 'offered' ? 'you' : 'work'}
                >
                  {row.fork.status === 'merged' ? 'Merged' : row.fork.status === 'offered' ? 'Offered' : 'Open'}
                </GlassStatus>
                <small>
                  {row.fork.creatorName} ·{' '}
                  {row.fork.baseVersion ? `from v${row.fork.baseVersion}` : 'base version unavailable'}
                  {row.fork.versionsAhead === null
                    ? ''
                    : ` · ${row.fork.versionsAhead} ${row.fork.versionsAhead === 1 ? 'version' : 'versions'} ahead`}
                </small>
              </span>
            </GlassMenuItem>
          </div>
        ),
      )}
    </div>
  );
}
