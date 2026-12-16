import { z } from 'zod';

import type { ImportRecipe } from './recipe.js';

const lockNames = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
] as const;
const toolNames = ['.nvmrc', '.node-version', '.tool-versions', 'mise.toml', '.mise.toml'] as const;
const workspaceNames = ['pnpm-workspace.yaml', 'lerna.json'] as const;
const viteConfig = /^vite\.config\.(?:[cm]?[jt]s)$/u;
const license = /^(?:licen[cs]e|copying|notice|copyright)(?:[._-][a-z0-9._-]+)?$/iu;
export const MAX_METADATA_FILES = 50;

export type SourceSnapshot = {
  source: { repository: string; id: number; revision: string };
  treeDigest: string;
  files: Readonly<Record<string, string>>;
  evidenceDigests: Readonly<Record<string, string>>;
  unsupported: boolean;
  evidence(paths: readonly string[]): Promise<Record<string, string>>;
};

export type InferredRecipe = {
  family: 'vite';
  packageManager: 'pnpm';
  version: string;
  build: ImportRecipe['build'];
};

const unresolvedSignal = z.enum([
  'unsupported_tree',
  'package_root',
  'package_manager',
  'lockfile',
  'build_script',
  'vite_output',
  'toolchain',
]);
type Unresolved = z.infer<typeof unresolvedSignal>;
export const RecipeSignalsSchema = z.strictObject({
  lockfiles: z.array(z.enum(lockNames)).max(lockNames.length),
  packageRoots: z.number().int().nonnegative(),
  packageManager: z.enum(['pnpm', 'npm', 'yarn', 'bun', 'unknown']),
  buildScript: z.enum(['vite', 'unrecognized', 'missing']),
  output: z.enum(['dist', 'unknown']),
  toolVersionFiles: z.array(z.enum(toolNames)).max(toolNames.length),
  nodeEngine: z.boolean(),
  unresolved: z.array(unresolvedSignal).max(unresolvedSignal.options.length),
});
export type RecipeSignals = z.infer<typeof RecipeSignalsSchema>;

const packageFields = z.object({
  packageManager: z.string().optional(),
  scripts: z.record(z.string(), z.string()).optional(),
  engines: z.record(z.string(), z.string()).optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
  workspaces: z.unknown().optional(),
});

export function isImportMetadataPath(path: string): boolean {
  const name = path.split('/').at(-1) ?? '';
  return (
    ['package.json', 'index.html', ...lockNames, ...toolNames, ...workspaceNames].includes(name) ||
    viteConfig.test(name) ||
    license.test(name)
  );
}

function packageJson(bytes: string | undefined): z.infer<typeof packageFields> | undefined {
  if (bytes === undefined) return;
  try {
    const result = packageFields.safeParse(JSON.parse(bytes));
    return result.success ? result.data : undefined;
  } catch {
    return;
  }
}

function managerName(value: string | undefined): RecipeSignals['packageManager'] {
  const name = value?.split('@', 1)[0];
  switch (name) {
    case 'pnpm':
    case 'npm':
    case 'yarn':
    case 'bun':
      return name;
    default:
      return 'unknown';
  }
}

function conflictingToolVersions(files: SourceSnapshot['files']): boolean {
  const asdf = /^nodejs\s+(\S+)/mu.exec(files['.tool-versions'] ?? '')?.[1];
  const versions = [files['.nvmrc'], files['.node-version'], asdf]
    .filter((version) => version !== undefined)
    .map((version) => version.trim().replace(/^v/u, ''));
  return new Set(versions).size > 1;
}

/** Propose only recipes with a known manager, root, command and output. */
export function inferRecipe(snapshot: SourceSnapshot): { candidate: InferredRecipe | null; signals: RecipeSignals } {
  const { files } = snapshot;
  const paths = Object.keys(files);
  const names = new Set(paths.map((path) => path.split('/').at(-1)));
  const pkg = packageJson(files['package.json']);
  const packageRoots = paths.filter((path) => path.split('/').at(-1) === 'package.json').length;
  const lockfiles = lockNames.filter((name) => names.has(name));
  const pin = /^pnpm@(\d{1,3}\.\d{1,3}\.\d{1,3})(?:\+sha(?:224|256|512)\.[a-f0-9]+)?$/u.exec(
    pkg?.packageManager ?? '',
  )?.[1];
  const vite = Boolean(pkg?.devDependencies?.vite || pkg?.dependencies?.vite);
  const script = pkg?.scripts?.build;
  const viteBuild = vite && script?.trim() === 'vite build' && !pkg?.scripts?.prebuild && !pkg?.scripts?.postbuild;
  const knownOutput = viteBuild && !paths.some((path) => viteConfig.test(path.split('/').at(-1) ?? ''));
  const unresolved: Unresolved[] = [];
  if (snapshot.unsupported) unresolved.push('unsupported_tree');
  if (!pkg || packageRoots !== 1 || pkg.workspaces !== undefined || workspaceNames.some((name) => names.has(name)))
    unresolved.push('package_root');
  if (!pin) unresolved.push('package_manager');
  if (
    lockfiles.length !== 1 ||
    !Object.hasOwn(files, 'pnpm-lock.yaml') ||
    paths.some((path) => path.endsWith('/pnpm-lock.yaml'))
  )
    unresolved.push('lockfile');
  if (!viteBuild) unresolved.push('build_script');
  if (!knownOutput) unresolved.push('vite_output');
  if (conflictingToolVersions(files)) unresolved.push('toolchain');

  const signals: RecipeSignals = {
    lockfiles,
    packageRoots,
    packageManager: managerName(pkg?.packageManager),
    buildScript: viteBuild ? 'vite' : script ? 'unrecognized' : 'missing',
    output: knownOutput ? 'dist' : 'unknown',
    toolVersionFiles: toolNames.filter((name) => Object.hasOwn(files, name)),
    nodeEngine: Boolean(pkg?.engines?.node),
    unresolved,
  };
  const candidate: InferredRecipe | null =
    unresolved.length || !pin
      ? null
      : {
          family: 'vite',
          packageManager: 'pnpm',
          version: pin,
          build: {
            install: [{ command: 'pnpm', args: ['install', '--frozen-lockfile'] }],
            build: [{ command: 'pnpm', args: ['run', 'build'] }],
            artifact: 'dist',
          },
        };
  return { signals, candidate };
}
