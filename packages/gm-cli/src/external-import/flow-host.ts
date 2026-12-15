import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { parse } from 'yaml';
import { z } from 'zod';

import type { GmContext } from '../command.js';
import { RegistrationRejected, runRegistration } from '../commands/games/register.js';
import { hostEnv, request } from '../commands/publish/index.js';
import { git } from './checkout.js';
import { candidateGit, createRepository, identifyRepository, targetHead } from './flow-repository.js';
import { runStandaloneConformance } from './conformance.js';
import { prepareCandidate, readCandidate, recipePath, verifyCandidateSetup } from './flow-candidate.js';
import { digest } from './flow-plan.js';
import { ImportBlocked, type ImportPorts, type StageInput } from './flow.js';
import { buildStandaloneImport, verifyStandaloneImportBuild, type ImportBuildReceipt } from './import.js';
import { parseRecipe } from './recipe.js';

const absolute = z.string().max(1000).refine(isAbsolute);
const sha = z.string().regex(/^[a-f0-9]{40}$/u);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
const gameId = z.templateLiteral(['g_', z.uuid()]);
const port = z.number().int().min(1024).max(65535);
const hostSetup = z.strictObject({
  planDigest: sha256,
  candidate: z.strictObject({ coreRoot: absolute, coreRevision: sha, adapter: absolute, port }).optional(),
  checkout: absolute.optional(),
  build: z
    .strictObject({
      sandboxBinary: absolute,
      toolchains: z.array(absolute).max(16).optional(),
      corepackCache: absolute.optional(),
      pnpmStore: absolute.optional(),
      npmCache: absolute.optional(),
    })
    .optional(),
  conformance: z
    .strictObject({
      conformanceToolchain: absolute,
      browserCache: absolute,
      softwareGl: z.boolean().optional(),
    })
    .optional(),
  play: z
    .strictObject({
      gameId,
      repositoryId: z.number().int().positive(),
      revision: sha,
      artifactDigest: sha256,
      visibility: z.literal('private'),
      outcome: z.literal('passed'),
      evidenceDigest: sha256,
    })
    .optional(),
});

export function readOperatorImportFile(file: string): unknown {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > 128 * 1024
    )
      throw new Error('expected a bounded private operator file');
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length !== stat.size) throw new Error('operator file changed during read');
    return JSON.parse(bytes.toString('utf8', 0, length)) as unknown;
  } finally {
    closeSync(fd);
  }
}

function setup(input: StageInput, file: string | undefined) {
  if (!file) throw new ImportBlocked('host_required');
  try {
    const host = hostSetup.parse(readOperatorImportFile(file));
    if (host.planDigest !== input.plan.planDigest) throw new Error('host plan is stale');
    return host;
  } catch {
    throw new ImportBlocked('host_required');
  }
}

export function importOperatorConnection(ctx: GmContext) {
  const { OGM_INTERNAL_TOKEN: token, OGM_API_PORT: apiPort } = hostEnv(ctx, ctx.home ?? homedir());
  if (!token || !apiPort) throw new ImportBlocked('host_required');
  return { token, api: `http://127.0.0.1:${apiPort}` };
}

function candidate(input: StageInput, ctx: GmContext, checkoutPath: string | undefined) {
  if (!checkoutPath) throw new ImportBlocked('host_required');
  const env = ctx.env ?? {};
  const repository = input.plan.target.repository;
  const { revision, adapterDigest } = input.results.adapt!;
  if (targetHead(input, env) !== revision) throw new ImportBlocked('repository_collision');
  let checkout: string;
  try {
    checkout = realpathSync(checkoutPath);
    if (candidateGit(checkout, env, ['rev-parse', 'HEAD']) !== revision) throw new Error('candidate is stale');
  } catch {
    throw new ImportBlocked('host_required');
  }
  const recipe = parseRecipe(JSON.parse(candidateGit(checkout, env, ['show', `${revision}:${recipePath}`])));
  const adapter = git(checkout, ['show', `${revision}:src/adapter.ts`], env, false);
  if (createHash('sha256').update(adapter).digest('hex') !== adapterDigest) throw new ImportBlocked('stage_failed');
  return { checkout, source: { repository, revision }, recipe };
}

function built(input: StageInput, recipe: ReturnType<typeof parseRecipe>): ImportBuildReceipt {
  const { sourceRevision, artifactDigest } = input.results.build!;
  return {
    sourceRevision,
    artifact: { path: recipe.build.artifact, algorithm: 'sha256-tree-v2', sha256: artifactDigest },
  };
}

const registeredFacts = z.object({
  game: z.object({
    id: gameId,
    slug: z.string(),
    repo: z.object({ owner: z.string(), name: z.string(), path: z.literal('') }),
    repoVisibility: z.literal('private'),
  }),
  visibility: z.literal('private'),
  daemon: z.object({ checkoutPath: absolute, port }),
});

async function findRegistration(input: StageInput, ctx: GmContext, checkout: string, daemonPort: number) {
  const { api, token } = importOperatorConnection(ctx);
  const { slug } = input.plan.request;
  const answer = await request(`${api}/internal/operator/games/${slug}`, {
    headers: { 'x-ogm-internal': token },
    signal: AbortSignal.timeout(20_000),
  });
  if (answer.status === 404) return undefined;
  if (answer.status !== 200) throw new Error('cannot read the import registration');
  const facts = registeredFacts.safeParse(JSON.parse(answer.body));
  if (!facts.success) throw new ImportBlocked('repository_collision');
  const { game, daemon } = facts.data;
  const repo = `${game.repo.owner}/${game.repo.name}`.toLowerCase();
  if (
    game.slug !== slug ||
    repo !== input.plan.target.repository ||
    daemon.checkoutPath !== checkout ||
    daemon.port !== daemonPort
  )
    throw new ImportBlocked('repository_collision');
  return {
    gameId: game.id,
    repositoryId: input.results.provision!.id,
    path: '' as const,
    slug,
    visibility: 'private' as const,
    repoVisibility: 'private' as const,
  };
}

function registrationInputs(input: StageInput, ctx: GmContext, file: string | undefined) {
  const host = setup(input, file);
  const { checkout, source, recipe } = candidate(input, ctx, host.checkout);
  let daemonPort: number;
  try {
    const config = parse(readFileSync(join(checkout, '.aiur', 'config'), 'utf8')) as { server?: { port?: unknown } };
    daemonPort = port.parse(config.server?.port);
    if (daemonPort !== host.candidate?.port) throw new Error('daemon port does not match the approved candidate');
  } catch {
    throw new ImportBlocked('host_required');
  }
  verifyStandaloneImportBuild(checkout, source, recipe, built(input, recipe), ctx.env ?? {}, true);
  return { checkout, daemonPort };
}

function registrationRefusal(error: unknown): ImportBlocked | undefined {
  if (!(error instanceof RegistrationRejected) || error.status !== 409) return;
  let code: unknown;
  try {
    code = JSON.parse(error.body).error;
  } catch {
    return;
  }
  if (code === 'daemon_port_taken' || code === 'repo_daemon_ambiguous' || code === 'owner_ambiguous')
    return new ImportBlocked('host_required', true);
  if (
    code === 'game_slug_taken' ||
    code === 'game_repo_already_registered' ||
    code === 'game_daemon_already_registered'
  )
    return new ImportBlocked('repository_collision', true);
}

function registrationPort(ctx: GmContext, file: string | undefined): ImportPorts['register'] {
  return {
    async run(input) {
      const { checkout, daemonPort } = registrationInputs(input, ctx, file);
      if (await findRegistration(input, ctx, checkout, daemonPort)) throw new ImportBlocked('repository_collision');
      try {
        await runRegistration(
          { ...ctx, out: () => {}, err: () => {}, json: true },
          [input.plan.request.slug],
          {
            repo: input.plan.target.repository,
            folder: '.',
            title: input.plan.request.title,
            visibility: 'private',
            'repo-visibility': 'private',
            'create-only': true,
            checkout,
          },
          input.beginWrite,
        );
      } catch (error) {
        throw registrationRefusal(error) ?? error;
      }
      const registration = await findRegistration(input, ctx, checkout, daemonPort);
      if (!registration) throw new Error('registration outcome is unknown');
      return registration;
    },
    async reconcile(input) {
      const { checkout, daemonPort } = registrationInputs(input, ctx, file);
      return findRegistration(input, ctx, checkout, daemonPort);
    },
  };
}

export function createImportPorts(ctx: GmContext, file?: string, stateDirectory?: string): ImportPorts {
  const env = ctx.env ?? {};
  const protection = { protectedRoots: [stateDirectory, ctx.assetsRoot, ctx.blobRoot].filter((path) => path != null) };
  return {
    provision: {
      async run(input) {
        verifyCandidateSetup(setup(input, file).candidate, env);
        importOperatorConnection(ctx);
        return createRepository(input, env);
      },
      async reconcile(input) {
        return identifyRepository(input, env);
      },
    },
    adapt: {
      async run(input) {
        const host = setup(input, file);
        if (!host.candidate) throw new ImportBlocked('host_required');
        return prepareCandidate(input, host.candidate, env);
      },
      async reconcile(input) {
        return readCandidate(input, env);
      },
    },
    build: {
      async run(input) {
        const host = setup(input, file);
        if (!host.build) throw new ImportBlocked('host_required');
        const { checkout, source, recipe } = candidate(input, ctx, host.checkout);
        await input.beforeSideEffect();
        const result = await buildStandaloneImport(checkout, source, recipe, env, {
          ...host.build,
          ...protection,
          beforeArtifactPromotion: input.beforeSideEffect,
        });
        return { sourceRevision: result.sourceRevision, artifactDigest: result.artifact.sha256 };
      },
    },
    conformance: {
      async run(input) {
        const host = setup(input, file);
        if (!host.build || !host.conformance) throw new ImportBlocked('host_required');
        const { checkout, source, recipe } = candidate(input, ctx, host.checkout);
        await input.beforeSideEffect();
        const report = await runStandaloneConformance(
          checkout,
          source,
          recipe,
          built(input, recipe),
          input.plan.request.slug,
          env,
          { ...host.build, ...host.conformance, ...protection },
        );
        return { reportDigest: report.sha256 };
      },
    },
    register: registrationPort(ctx, file),
    complete: {
      async run(input) {
        const { play } = setup(input, file);
        const { checkout, daemonPort } = registrationInputs(input, ctx, file);
        const registration = await findRegistration(input, ctx, checkout, daemonPort);
        if (
          !play ||
          play.gameId !== input.results.register!.gameId ||
          play.gameId !== registration?.gameId ||
          play.repositoryId !== registration.repositoryId ||
          play.revision !== input.results.adapt!.revision ||
          play.artifactDigest !== input.results.build!.artifactDigest
        )
          throw new ImportBlocked('host_required');
        return { playDigest: digest(play) };
      },
    },
  };
}
