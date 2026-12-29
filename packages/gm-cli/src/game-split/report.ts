import type { Finding } from './findings.js';
import type { SplitReport } from './split.js';

const size = (bytes: number) => (bytes < 1e6 ? `${(bytes / 1e3).toFixed(1)} kB` : `${(bytes / 1e6).toFixed(1)} MB`);

const list = <T>(title: string, items: readonly T[] | null, line: (item: T) => string): string[] =>
  items === null
    ? [`${title}: not checked`]
    : [`${title}: ${items.length || 'none'}`, ...items.map((item) => `  ${line(item)}`)];
const finding = ({ path, detail }: Finding) => `${path}  ${detail}`;

export function renderSplitReport(report: SplitReport): string[] {
  const { releases, build } = report;
  return [
    `${report.oldRepo} games/${report.slug} at ${report.oldMain.slice(0, 12)} → ${report.newRepo} at ${report.newMain.slice(0, 12)}`,
    `core: ${report.core}`,
    `commits: ${report.commits.written} of ${report.commits.read}`,
    `history: ${size(report.historyBytes)}, left behind today: ${report.dropped.files} evidence files, ${size(report.dropped.bytes)}`,
    `releases: ${releases.mapped} of ${releases.tags} tags mapped, current release ${releases.published}`,
    ...releases.unmapped.map((tag) => `  not mapped: ${tag}`),
    ...list('paths', report.paths, ({ path, files, bytes }) => `${path}  ${files} files, ${size(bytes)}`),
    ...list('added files', report.added, (path) => path),
    ...list('imports from outside the folder', report.outside, finding),
    ...list('old paths in code', report.oldPaths, finding),
    ...list('open pull requests', report.pulls, ({ number, title }) => `#${number} ${title}`),
    ...list('secrets in history', report.secrets, finding),
    ...list('pack files in history', report.packFiles, finding),
    ...list('release gate', report.gate, ({ code, detail, paths }) => `${code} (${paths}): ${detail}`),
    ...list('files the build leaves outside dist/ and generated/', build && build.stray, (path) => path),
    ...(build ? list('files that differ only in times or chunk names', build.stampsOnly, (path) => path) : []),
    ...list(
      build ? `build differences in ${build.files} files` : 'build differences',
      build && build.differences,
      ({ path, reason }) => `${path}  ${reason}`,
    ),
  ];
}
