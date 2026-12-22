import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { SDK_PROTOCOL } from '@ogm/contracts/bridge';
import { backScreens, gameManifestSchema, type GameManifest } from '@ogm/contracts/game';
import { z } from 'zod';

import { CommandError } from '../command.js';
import { trustedExecutable } from '../publish-sandbox.js';
import { canonicalCheckout, git, sourceChanged, type Environment } from './checkout.js';
import {
  runImportRecipePhase,
  verifyStandaloneImportBuild,
  withImportSnapshot,
  type ImportBuildOptions,
  type ImportBuildReceipt,
  type StandaloneImportSource,
} from './guarded-build.js';
import { runRecipeStep } from './process.js';
import type { ImportRecipe } from './recipe.js';
import { createImportSandbox } from './sandbox.js';

export type ImportConformanceOptions = ImportBuildOptions & {
  conformanceToolchain: string;
  browserCache: string;
  softwareGl?: boolean;
};

const reportSchema = z.object({
  sdkProtocol: z.literal(SDK_PROTOCOL),
  game: z.object({ manifestId: z.string() }),
  checks: z
    .array(z.object({ id: z.string().regex(/^C(?:[0-9]|1[0-4])$/), status: z.enum(['pass', 'fail', 'unchecked']) }))
    .min(14)
    .max(15),
});

function readReport(directory: string): Buffer {
  const path = join(directory, 'conformance.json');
  try {
    if (realpathSync(path) !== path) throw new Error();
    const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(file);
      const { size } = stat;
      if (!stat.isFile() || size < 1 || size > 512 * 1024) throw new Error();
      const bytes = Buffer.alloc(size);
      if (readSync(file, bytes) !== size) throw new Error();
      return bytes;
    } finally {
      closeSync(file);
    }
  } catch {
    throw new CommandError('isolated conformance did not produce a bounded report');
  }
}

/** The generic suite deliberately marks unavailable capabilities unchecked. Require checks for declared features. */
function requiredChecks(manifest: GameManifest): string[] {
  const required = ['C1', 'C6', 'C8'];
  if (manifest.saves) required.push('C3');
  if (manifest.migratesFrom !== undefined) required.push('C4');
  if (manifest.capabilities.length) required.push('C5');
  if (manifest.palette.items.length) required.push('C11');
  if (backScreens(manifest).some((screen) => screen.tap.every((step) => !step.startsWith('host:'))))
    required.push('C12');
  if (manifest.portable?.targets.some((target) => target !== 'web')) {
    required.push('C13');
    if (manifest.saves) required.push('C14');
  }
  return required;
}

export function verifyImportConformanceReport(bytes: Buffer, manifest: GameManifest): void {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new CommandError('isolated conformance did not produce a valid report');
  }
  const result = reportSchema.safeParse(value);
  if (!result.success || result.data.game.manifestId !== manifest.id)
    throw new CommandError('isolated conformance report does not match the imported game');
  const statuses = new Map(result.data.checks.map((check) => [check.id, check.status] as const));
  if (
    statuses.size !== result.data.checks.length ||
    Array.from({ length: 14 }, (_, index) => `C${index + 1}`).some((id) => !statuses.has(id)) ||
    result.data.checks.some((check) => check.status === 'fail') ||
    requiredChecks(manifest).some((id) => statuses.get(id) !== 'pass')
  )
    throw new CommandError('isolated conformance has a failed or unchecked required check');
}

/** Run the installed SDK runner and its build children inside the native sandbox with a fresh loopback. */
export async function runStandaloneConformance(
  checkoutInput: string,
  source: StandaloneImportSource,
  recipe: ImportRecipe,
  build: ImportBuildReceipt,
  slug: string,
  env: Environment,
  options: ImportConformanceOptions,
): Promise<{ sha256: string }> {
  const checkout = canonicalCheckout(checkoutInput);
  verifyStandaloneImportBuild(checkout, source, recipe, build, env);
  const manifest = gameManifestSchema.parse(
    JSON.parse(git(checkout, ['show', `${source.revision}:gm.manifest.json`], env)),
  );
  if (manifest.id !== slug) throw new CommandError('candidate manifest does not match the import slug');
  const { sandboxBinary, conformanceToolchain, browserCache } = options;
  if (!sandboxBinary || !conformanceToolchain || !browserCache)
    throw new CommandError('an installed isolated SDK runner and browser are required');
  const sha256 = await withImportSnapshot(checkout, source.revision, env, async (snapshot) => {
    const sandbox = createImportSandbox(snapshot, env, {
      ...options,
      sandboxBinary,
      toolchains: [conformanceToolchain, ...(options.toolchains ?? [])],
      conformanceBrowserCache: browserCache,
      protectedRoots: [checkout, ...(options.protectedRoots ?? [])],
    });
    let report: Buffer;
    try {
      await runImportRecipePhase(snapshot, 'install', recipe.build.install, sandbox, options.stepTimeoutMs);
      // The reviewed build can stage generated engine inputs that the SDK's two Vite modes reuse.
      await runImportRecipePhase(snapshot, 'build', recipe.build.build, sandbox, options.stepTimeoutMs);
      const out = join(sandbox.scratch, 'report');
      const runner = join(sandbox.scratch, 'toolchain-0', 'bin', 'gm-sdk');
      const tool = (name: string) => trustedExecutable(name, [checkout, snapshot], '/usr/sbin:/usr/bin:/sbin:/bin');
      await runRecipeStep(
        sandbox.binary,
        [
          'sandbox',
          '-P',
          'gameconformance',
          '-C',
          snapshot,
          '--',
          tool('unshare'),
          '-rn',
          '/bin/sh',
          '-c',
          '"$1" link set lo up || exit; shift; exec "$@"',
          'sh',
          tool('ip'),
          runner,
          'check',
          snapshot,
          '--out',
          out,
          ...(options.softwareGl ? ['--software-gl'] : []),
        ],
        snapshot,
        sandbox.env,
        options.stepTimeoutMs ?? 30 * 60_000,
        'conformance',
        0,
      );
      report = readReport(out);
    } finally {
      sandbox.cleanup();
    }
    if (
      git(snapshot, ['rev-parse', 'HEAD'], env) !== source.revision ||
      sourceChanged(snapshot, recipe.build.artifact, env)
    )
      throw new CommandError('conformance changed the reviewed source');
    verifyImportConformanceReport(report, manifest);
    return createHash('sha256').update(`${source.revision}\n${build.artifact.sha256}\n`).update(report).digest('hex');
  });
  verifyStandaloneImportBuild(checkout, source, recipe, build, env);
  return { sha256 };
}
