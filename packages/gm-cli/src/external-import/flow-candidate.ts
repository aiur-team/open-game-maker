import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { gameManifestSchema } from '@ogm/contracts';
import { renderStandaloneTemplate, type StandaloneFile } from '@ogm/game-repo-template';
import { assembleCorePin } from '@ogm/game-repo-template/core-pin';

import { isolatedGitEnvironment, type Environment } from './checkout.js';
import { digest } from './flow-plan.js';
import { candidateGit, disableImportActions, targetHead } from './flow-repository.js';
import { ImportBlocked, type StageInput } from './flow.js';
import { parseRecipe } from './recipe.js';

export const recipePath = 'ogm.import-recipe.json';
const externalSourcePath = 'upstream/source';
const execute = promisify(execFile);
const overlayPaths = ['index.html', 'src/main.ts', 'src/adapter.ts', 'vite.config.ts'] as const;
const checksum = (contents: string | Uint8Array) => createHash('sha256').update(contents).digest('hex');

export type CandidateSetup = {
  coreRoot: string;
  coreRevision: string;
  adapter: string;
  port: number;
};

function reviewedFile(directory: string, path: string): string {
  const fullPath = join(directory, path);
  const stats = lstatSync(fullPath);
  if (!stats.isFile() || stats.size > 256 * 1024) throw new ImportBlocked('host_required');
  return readFileSync(fullPath, 'utf8');
}

function provenance(input: StageInput) {
  return {
    id: input.plan.id,
    planDigest: input.plan.planDigest,
    rightsDigest: digest(input.rights),
    upstream: input.plan.source,
    treeDigest: input.plan.treeDigest,
  };
}

export function verifyCandidateSetup(setup: CandidateSetup | undefined, env: Environment): CandidateSetup {
  try {
    if (
      !setup ||
      !statSync(setup.adapter).isDirectory() ||
      candidateGit(setup.coreRoot, env, ['rev-parse', 'HEAD']) !== setup.coreRevision
    )
      throw new Error('candidate setup is stale');
    return setup;
  } catch {
    throw new ImportBlocked('host_required');
  }
}

async function renderCandidate(input: StageInput, setup: CandidateSetup, env: Environment) {
  const manifest = JSON.parse(reviewedFile(setup.adapter, 'package.json')) as Parameters<
    typeof assembleCorePin
  >[0]['manifest'];
  if (manifest.packageManager !== `pnpm@${input.plan.candidate!.version}`) throw new ImportBlocked('host_required');
  const deadline = AbortSignal.timeout(10 * 60_000);
  const pin = await assembleCorePin({
    async run(file, args, options) {
      const { stdout, stderr } = await execute(file, [...args], {
        cwd: options.cwd,
        env: { ...isolatedGitEnvironment(env), ...options.env },
        signal: deadline,
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
      });
      return { code: 0, stdout, stderr };
    },
    coreRoot: setup.coreRoot,
    manifest,
    lock: reviewedFile(setup.adapter, 'pnpm-lock.yaml'),
  });
  if (pin.sha !== setup.coreRevision) throw new ImportBlocked('host_required');
  const { slug, title } = input.plan.request;
  const files = renderStandaloneTemplate({
    slug,
    title,
    repo: input.plan.target.repository,
    port: setup.port,
    pin,
  }).files;
  const replacements = new Map<string, string>(overlayPaths.map((path) => [path, reviewedFile(setup.adapter, path)]));
  replacements.set(
    'gm.manifest.json',
    JSON.stringify(
      gameManifestSchema.parse({
        ...JSON.parse(reviewedFile(setup.adapter, 'gm.manifest.json')),
        id: slug,
        title,
      }),
    ),
  );
  const source = JSON.parse(String(files.find(({ path }) => path === 'source.json')!.content));
  replacements.set('source.json', JSON.stringify({ ...source, import: provenance(input) }, null, 2));
  replacements.set(
    'RIGHTS.md',
    [
      '# Rights',
      '',
      'This import is approved for a private draft.',
      'The original source and its rights notices are in upstream/source/.',
      '',
    ].join('\n'),
  );
  const adapterDigest = checksum(replacements.get('src/adapter.ts')!);
  const adapterLock = JSON.stringify({
    name: '@gm/sdk/external',
    version: '1',
    revision: pin.sha,
    sourceSha256: adapterDigest,
  });
  const approved = input.plan.candidate!;
  const recipe = parseRecipe({
    version: 1,
    upstream: { repository: input.plan.source.repository, revision: input.plan.source.revision },
    engine: { name: approved.family, version: 'reviewed', toolchain: `pnpm@${approved.version}` },
    adapter: {
      name: '@gm/sdk/external',
      version: '1',
      revision: pin.sha,
      evidence: { path: 'adapter.lock.json', sha256: checksum(adapterLock) },
    },
    licenses: Object.entries(input.rights!.evidence).map(([path, sha256]) => ({
      path: `${externalSourcePath}/${path}`,
      sha256,
      description: 'Reviewed private import evidence',
    })),
    capabilities: [{ name: 'runtime', status: 'unknown', evidence: 'Pending host conformance' }],
    build: approved.build,
  });
  return {
    files: [
      ...files.map((file) => ({ ...file, content: replacements.get(file.path) ?? file.content })),
      { path: recipePath, content: JSON.stringify(recipe, null, 2) },
      { path: 'adapter.lock.json', content: adapterLock },
    ],
    adapterDigest,
    coreRevision: pin.sha,
  };
}

function addGenerated(cwd: string, files: StandaloneFile[], env: Environment) {
  for (const { path, content, mode } of files) {
    const object = candidateGit(cwd, env, ['hash-object', '-w', '--stdin'], Buffer.from(content));
    candidateGit(cwd, env, ['update-index', '--add', '--cacheinfo', `${mode ?? '100644'},${object},${path}`]);
  }
}

export function readCandidate(input: StageInput, env: Environment) {
  const candidate = input.intent?.candidate;
  const head = targetHead(input, env);
  if (!head) return undefined;
  if (!candidate || head !== candidate.revision) throw new ImportBlocked('repository_collision');
  return candidate;
}

export async function prepareCandidate(input: StageInput, setup: CandidateSetup, env: Environment) {
  if (targetHead(input, env)) throw new ImportBlocked('repository_collision');
  let rendered;
  try {
    // Read only operator-provided adapter inputs and the pinned core before touching candidate Git history.
    rendered = await renderCandidate(input, verifyCandidateSetup(setup, env), env);
  } catch {
    throw new ImportBlocked('host_required');
  }
  const cwd = mkdtempSync(join(tmpdir(), 'ogm-import-candidate-'));
  try {
    const original = input.plan.source;
    candidateGit(cwd, env, ['init', '--bare', '--template=']);
    candidateGit(cwd, env, ['fetch', '--no-tags', `https://github.com/${original.repository}.git`, original.revision]);
    candidateGit(cwd, env, ['read-tree', `--prefix=${externalSourcePath}/`, original.revision]);
    addGenerated(cwd, rendered.files, env);
    const tree = candidateGit(cwd, env, ['write-tree']);
    const revision = candidateGit(cwd, env, [
      'commit-tree',
      tree,
      '-p',
      original.revision,
      '-m',
      'Prepare standalone game import',
    ]);
    const candidate = { revision, coreRevision: rendered.coreRevision, adapterDigest: rendered.adapterDigest };
    try {
      await disableImportActions(input, env);
    } catch (error) {
      if (error instanceof ImportBlocked) throw error;
      throw new ImportBlocked('host_required');
    }
    await input.beginWrite(candidate);
    candidateGit(cwd, env, [
      'push',
      '--force-with-lease=refs/heads/main:',
      `https://github.com/${input.plan.target.repository}.git`,
      `${revision}:refs/heads/main`,
    ]);
    if (targetHead(input, env) !== revision) throw new Error('candidate push outcome is unknown');
    return candidate;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
