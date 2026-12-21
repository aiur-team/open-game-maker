import { lstatSync, realpathSync } from 'node:fs';

import { CommandError } from './command.js';

type ReadTree = (args: string[]) => string;

/** Resolve the build directory from the same immutable tree as the requested release. */
export function committedOverlayDirectory(readTree: ReadTree, commit: string, gamePath: string): '' | 'ogm' {
  if (gamePath !== '') return '';
  const entries = (paths: string[]) => {
    const output = readTree(['ls-tree', '-z', '--full-tree', commit, '--', ...paths]);
    return new Map(
      output
        .split('\0')
        .filter(Boolean)
        .map((line) => {
          const [metadata, path] = line.split('\t');
          return [path!, metadata!.split(' ')[0]!];
        }),
    );
  };
  const root = entries(['ogm', 'gm.manifest.json', '.ogm-build.json']);
  const ogmMode = root.get('ogm');
  if (ogmMode === '120000' || ogmMode === '160000') throw new CommandError('ogm must be a real directory');
  if (ogmMode !== '040000') return '';
  const marker = entries(['ogm/gm.manifest.json']).get('ogm/gm.manifest.json');
  if (marker === undefined) return '';
  if (marker !== '100644' && marker !== '100755') throw new CommandError('ogm/gm.manifest.json must be a regular file');
  if (root.has('gm.manifest.json') || root.has('.ogm-build.json'))
    throw new CommandError('ambiguous game layout: root and ogm game markers');
  return 'ogm';
}

type SourceGit = (args: string[]) => { ok: boolean; out: string };

/** Verify source ownership across the entire fork, including files outside the overlay build directory. */
export function publishSourceIntegrityProblem(
  git: SourceGit,
  commit: string,
  assetCacheName: string,
  standalone: boolean,
  overlay: '' | 'ogm',
  extraOutput?: string,
): string | undefined {
  const currentHead = git(['rev-parse', 'HEAD']);
  const sourceDiff = git(['diff', '--quiet', 'HEAD', '--']);
  const buildPrefix = overlay ? `${overlay}/` : '';
  const sourcePaths = [
    '--',
    '.',
    `:(exclude)${assetCacheName}`,
    ...(standalone ? [`:(exclude)${buildPrefix}node_modules/**`, `:(exclude)${buildPrefix}dist/**`] : []),
    ...(extraOutput ? [`:(top,exclude,literal)${extraOutput}`] : []),
  ];
  const ignoredSource = standalone
    ? git([
        'ls-files',
        '--others',
        '--ignored',
        '--exclude-standard',
        ...sourcePaths,
        `:(exclude)${buildPrefix}public/a/**`,
        `:(exclude)${buildPrefix}public/assets/**`,
        ...(overlay ? [`:(exclude)${buildPrefix}generated/**`] : []),
      ])
    : undefined;
  const sourceStatus = git(['status', '--porcelain', '--untracked-files=all', ...sourcePaths]);
  if (ignoredSource && (!ignoredSource.ok || ignoredSource.out))
    return 'the game checks left ignored files outside dependency, asset, and build output paths';
  if (!currentHead.ok || currentHead.out.trim() !== commit || !sourceDiff.ok || !sourceStatus.ok || sourceStatus.out)
    return 'the game checks changed the source commit or tracked files';
}

/** Check the parent directories before host-side capture reads or cleanup of a game-controlled command. */
export function publishCaptureGuard(cwd: string, captureDir: string): () => void {
  const paths = [cwd, captureDir];
  const canonical = paths.map((path) => realpathSync(path));
  return () => {
    try {
      if (paths.every((path, index) => lstatSync(path).isDirectory() && realpathSync(path) === canonical[index]))
        return;
    } catch {
      // A missing directory is unsafe to use in a host-side operation as well.
    }
    throw new CommandError('the game checks replaced the working directory or output capture path');
  };
}
