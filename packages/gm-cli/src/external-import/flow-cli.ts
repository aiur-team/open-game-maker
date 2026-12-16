import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { ImportRequest, ImportRunId, projectImportRunView, type ImportRunView } from '@ogm/contracts';

import { CommandError, EXIT, UsageError, type FlagSpec, type GmContext } from '../command.js';
import { printJson } from '../context.js';
import { createImportRunOperator, runApiImport } from './flow-api.js';
import { ImportBlocked, initialImport, planImport, runImport } from './flow.js';
import { createImportPorts, importOperatorConnection, readOperatorImportFile } from './flow-host.js';
import { FileImportStore } from './flow-store.js';
import type { ImportPlan, SourceReader } from './flow-plan.js';
import { inspectSource } from './plan-source.js';

const IMPORT_HELP = 'gm help games import';
export const stateDirectoryFlag = { type: 'string', help: 'private operator-state directory for import runs' } as const;
export const importFlowFlags = {
  'dry-run': { type: 'boolean', help: 'inspect the source and save a private local plan' },
  slug: { type: 'string', help: 'game slug and standalone repository name for a URL plan' },
  title: { type: 'string', help: 'game title for a URL plan (defaults to the slug words)' },
  apply: { type: 'string', help: 'apply a saved import plan by ID' },
  resume: { type: 'string', help: 'resume a saved import run by ID' },
  'from-api': { type: 'boolean', help: 'claim and resume an API-admitted run on the Executor host' },
  rights: { type: 'string', help: 'operator-reviewed JSON rights receipt for the saved plan' },
  host: { type: 'string', help: 'private JSON file with Executor host prerequisites' },
  'state-dir': stateDirectoryFlag,
} satisfies FlagSpec;

export function isImportFlow(args: string[], flags: Record<string, unknown>): boolean {
  return args.length > 0 || Object.keys(importFlowFlags).some((flag) => flags[flag] !== undefined);
}

function stateDirectory(ctx: GmContext, override: unknown): string {
  if (typeof override === 'string') {
    if (!override.trim()) throw new UsageError('state directory cannot be empty', IMPORT_HELP);
    return resolve(ctx.cwd, override);
  }
  return join(ctx.home ?? homedir(), '.local', 'state', 'ogm', 'imports');
}

function readRights(ctx: GmContext, path: unknown): unknown {
  if (typeof path !== 'string') return undefined;
  try {
    return readOperatorImportFile(resolve(ctx.cwd, path));
  } catch {
    throw new CommandError('cannot read a bounded private JSON rights receipt');
  }
}

function printPlan(ctx: GmContext, plan: ImportPlan): void {
  if (ctx.json) return printJson(ctx, plan);
  ctx.out(`${plan.id} pins ${plan.source.repository} at ${plan.source.revision}`);
  ctx.out(`Private target ${plan.target.repository}`);
  ctx.out(`Plan SHA-256 ${plan.planDigest}`);
  if (plan.candidate) {
    for (const { command, args } of [...plan.candidate.build.install, ...plan.candidate.build.build]) {
      ctx.out([command, ...args].join(' '));
    }
    ctx.out(`Artifact ${plan.candidate.build.artifact}`);
  }
  for (const blocker of plan.blockers) ctx.out(`${blocker.code} at ${blocker.stage}`);
  ctx.out('Use --json to read the evidence digests and host stages.');
}

function importNextAction(view: ImportRunView, fromApi: boolean): string {
  const resume = fromApi ? '--resume <run-id> --from-api' : '--resume';
  switch (view.blockers[0]?.code) {
    case 'source_unavailable':
      return 'Resume once GitHub source evidence is available.';
    case 'recipe_needs_input':
      return 'Resolve the recipe signals and make a fresh URL plan.';
    case 'rights_review_required':
      return fromApi
        ? `Review the pinned evidence, then use ${resume} --rights <file>.`
        : 'Review the pinned evidence, then apply or resume with --rights <file>.';
    case 'repository_collision':
    case 'outcome_unknown':
      return `Have the Executor verify the existing identity, then use ${resume}.`;
    case 'host_required':
      return 'Have the Executor prepare the current host stage, then resume with --host <file>.';
  }
  if (view.status === 'complete')
    return 'Private draft ready. Use the existing release and catalog commands when authorized.';
  if (view.status === 'cancelled') return 'Run cancelled.';
  return `Use ${resume} with this run ID to continue.`;
}

function printRun(ctx: GmContext, view: ImportRunView, fromApi = false): void {
  if (ctx.json) return printJson(ctx, view);
  ctx.out(`${view.id} ${view.status} at ${view.currentStage}, attempt ${view.attempt}`);
  ctx.out(`Source ${view.source.repository}${view.source.revision ? ` at ${view.source.revision}` : ''}`);
  ctx.out(`Private target ${view.target.repository}${view.gameId ? `, game ${view.gameId}` : ''}`);
  for (const receipt of view.receipts) {
    ctx.out(
      `${receipt.stage} ${receipt.outcome} on attempt ${receipt.attempt}${receipt.evidenceDigest ? ` (${receipt.evidenceDigest})` : ''}`,
    );
    if (receipt.artifactDigest) ctx.out(`Artifact SHA-256 ${receipt.artifactDigest}`);
  }
  for (const blocker of view.blockers) ctx.out(`${blocker.code} at ${blocker.stage}`);
  ctx.out(importNextAction(view, fromApi));
}

export function showImportRun(ctx: GmContext, id: string, directory: unknown): number {
  const recorded = new FileImportStore(stateDirectory(ctx, directory)).read(id);
  printRun(ctx, projectImportRunView(recorded.view), recorded.apiManaged === true);
  return EXIT.ok;
}

async function savePlan(
  ctx: GmContext,
  args: string[],
  flags: Record<string, unknown>,
  store: FileImportStore,
  read: SourceReader,
) {
  if (args.length !== 1 || flags.rights !== undefined || flags.host !== undefined) {
    throw new UsageError('dry run needs one source URL and --slug', IMPORT_HELP);
  }
  const slug = typeof flags.slug === 'string' ? flags.slug : '';
  const request = ImportRequest.safeParse({
    upstreamUrl: args[0],
    slug,
    title: flags.title ?? slug.replaceAll('-', ' '),
  });
  if (!request.success) {
    const field = request.error.issues[0]?.path[0];
    const message = field === 'upstreamUrl' ? 'invalid GitHub HTTPS source URL' : `invalid import ${String(field)}`;
    throw new UsageError(message, IMPORT_HELP);
  }
  const plan = await planImport(request.data, read);
  store.save(initialImport(plan));
  printPlan(ctx, plan);
  return EXIT.ok;
}

export async function runImportFlow(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  const { apply, resume } = flags;
  const dryRun = flags['dry-run'] === true;
  const fromApi = flags['from-api'] === true;
  if ([dryRun, apply !== undefined, resume !== undefined].filter(Boolean).length !== 1)
    throw new UsageError('choose exactly one of --dry-run, --apply and --resume', IMPORT_HELP);
  if (fromApi && resume === undefined) throw new UsageError('--from-api requires --resume', IMPORT_HELP);
  const directory = stateDirectory(ctx, flags['state-dir']);
  const store = new FileImportStore(fromApi ? join(directory, 'api') : directory);
  const readSource: SourceReader = (url, expected) => inspectSource(url, ctx.env ?? {}, expected);
  if (dryRun) return savePlan(ctx, args, flags, store, readSource);

  const id = ImportRunId.safeParse(apply ?? resume);
  if (!id.success || args.length || flags.slug !== undefined || flags.title !== undefined) {
    throw new UsageError('apply and resume take a saved run ID', IMPORT_HELP);
  }
  const rights = readRights(ctx, flags.rights);
  const host = typeof flags.host === 'string' ? resolve(ctx.cwd, flags.host) : undefined;
  try {
    const ports = createImportPorts(ctx, host, directory);
    const options = { store, readSource, ports, rights };
    const view = fromApi
      ? await runApiImport(id.data, createImportRunOperator(id.data, importOperatorConnection(ctx)), options)
      : await runImport(id.data, options);
    printRun(ctx, view, fromApi);
    if (view.status === 'complete') return EXIT.ok;
    return view.blockers.some(({ code }) => code === 'host_required') ? EXIT.host : EXIT.failed;
  } catch (error) {
    if (!(error instanceof ImportBlocked)) throw error;
    ctx.err(error.code);
    return error.code === 'import_busy' || error.code === 'host_required' ? EXIT.host : EXIT.failed;
  }
}
