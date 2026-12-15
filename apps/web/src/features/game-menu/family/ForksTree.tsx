import { GlassButton, GlassMenuItem, GlassPane, GlassStatus } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import type { ForkHistory, ForkNode } from './forks-types';
import './forks-tool.css';

type Row = { type: 'release'; release: ForkHistory } | { type: 'fork'; fork: ForkNode };
const rowY = (index: number) => index * 64 + 32;

function treeRows(history: ForkHistory[], forks: ForkNode[]): Row[] {
  const rows: Row[] = [];
  const releaseIds = new Set(history.map((release) => release.id));
  for (const release of history) {
    for (const fork of forks.filter((item) => item.baseReleaseId === release.id)) rows.push({ type: 'fork', fork });
    rows.push({ type: 'release', release });
  }
  for (const fork of forks.filter((item) => !item.baseReleaseId || !releaseIds.has(item.baseReleaseId)))
    rows.push({ type: 'fork', fork });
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
            {base !== undefined && <path d={`M40 ${base} C40 ${base - 20} 82 ${y + 20} 82 ${y}`} stroke={color} />}
            {merged !== undefined && (
              <path d={`M82 ${y} C82 ${y - 20} 40 ${merged + 20} 40 ${merged}`} stroke={color} />
            )}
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
      <GlassPane strong className="fork-empty">
        <Icon name="fork" />
        <h3>No forks yet</h3>
        <p>{onFork ? 'Fork this game to make your own version.' : 'No forks have been shared yet.'}</p>
        {onFork && (
          <GlassButton tone="create" block disabled={forking} onClick={onFork}>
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
                  tone={row.fork.status === 'merged' ? 'done' : row.fork.status === 'offered' ? 'you' : 'work'}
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
