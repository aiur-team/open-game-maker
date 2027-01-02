import { GlassButton, GlassMenuItem } from '../../../components/glass';
import { forkLine, STATUS, type ForkHistory, type ForkNode } from './forks-types';
import './forks-tool.css';

// The board's branch curves (ForksTree.dc.html lines 69-71) bend a little differently per status.
const BEND = { offered: [19, 14, 34], merged: [19, 14, 32], open: [18, 13, 32] } as const;
const branch = (base: number, y: number, status: ForkNode['status']) => {
  const [a, b, c] = BEND[status];
  return `M40 ${base}C40 ${base - a} 82 ${base - b} 82 ${base - c}V${y}`;
};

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
    <svg
      className="ft-lines"
      viewBox={`0 0 100 ${rows.length * 64}`}
      style={{ height: rows.length * 64 }}
      fill="none"
      strokeWidth="4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {main.length > 1 && <path d={`M40 ${main[0]}V${main[main.length - 1]}`} stroke="var(--forks-line)" />}
      {rows.map((row, index) => {
        const y = rowY(index);
        if (row.type === 'release')
          return (
            <circle
              key={row.release.id}
              cx="40"
              cy={y}
              r={row.release.live ? 8 : 6}
              fill={row.release.live ? 'var(--green)' : 'var(--ink)'}
            />
          );
        const base = row.fork.baseReleaseId ? releases.get(row.fork.baseReleaseId) : undefined;
        const merged = row.fork.mergedIntoReleaseId ? releases.get(row.fork.mergedIntoReleaseId) : undefined;
        const color = `var(--${{ merged: 'purple', offered: 'orange', open: 'blue' }[row.fork.status]})`;
        return (
          <g
            key={row.fork.id}
            data-fork-id={row.fork.id}
            data-base-release-id={row.fork.baseReleaseId ?? undefined}
            data-merged-release-id={row.fork.mergedIntoReleaseId ?? undefined}
          >
            {base !== undefined && <path d={branch(base, y, row.fork.status)} stroke={color} />}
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
  checking,
  copyOf,
}: {
  history: ForkHistory[];
  forks: ForkNode[];
  /** The original's title, when this game is itself a fork. */
  copyOf?: string;
  onSelect(fork: ForkNode): void;
  onFork?(): void;
  forking?: boolean;
  /** Whether the game can be copied is still being read. */
  checking?: boolean;
}) {
  if (!forks.length)
    return (
      <section className="fd-state">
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
        <h2>{copyOf ? `Fork of ${copyOf}` : 'No forks yet'}</h2>
        {copyOf ? null : (
          <p>{onFork ? 'Fork this game to make your own version.' : 'No forks have been shared yet.'}</p>
        )}
        {onFork && (
          <GlassButton tone="create" className="btn new" block disabled={forking || checking} onClick={onFork}>
            {forking ? 'Creating fork…' : 'Fork this game'}
          </GlassButton>
        )}
      </section>
    );
  const rows = treeRows(history, forks);
  const version = new Map(history.map((release) => [release.id, release.version]));
  return (
    <div className="ft-inner">
      <div className="ft-flow" role="list" aria-label="Fork version history">
        <ForkLines rows={rows} />
        {rows.map((row) =>
          row.type === 'release' ? (
            <div className="ft-row" role="listitem" key={row.release.id} data-release-id={row.release.id}>
              <div className="ft-copy">
                <div className="ft-version">
                  <strong>v{row.release.version}</strong>
                  {row.release.live && <span className="ft-pill live">Live</span>}
                </div>
                {row.release.summary && <div className="ft-sub">{row.release.summary}</div>}
              </div>
            </div>
          ) : (
            <div className="ft-row" role="listitem" key={row.fork.id}>
              <GlassMenuItem
                className="ft-link"
                aria-label={`${row.fork.title} fork`}
                onClick={() => onSelect(row.fork)}
              >
                <span className="ft-line">
                  <span className="ft-title">{row.fork.title}</span>
                  <span className={`ft-pill ${row.fork.status}`}>{STATUS[row.fork.status]}</span>
                </span>
                <span className="ft-sub">{forkLine(row.fork, version)}</span>
              </GlassMenuItem>
            </div>
          ),
        )}
      </div>
    </div>
  );
}
