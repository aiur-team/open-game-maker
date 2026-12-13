import { mkdir, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import {
  applySwitch,
  assertStandaloneFiles,
  CORE_RELEASE_SET_PATH,
  diagnose,
  planSwitch,
  registryProfile,
  verifyStandaloneVendoredLock,
  type CoreReleaseSet,
  type VerifiedRegistryBump,
} from '@ogm/core-release';

import type { CommandOptions, RunCommand } from './bump.js';
import { readStandalonePin, VENDOR_PIN_PATH } from './pin.js';

export type StandaloneBump =
  | { readonly mode: 'vendor'; readonly sha: string }
  | { readonly mode: 'registry'; readonly set: CoreReleaseSet; readonly verified: VerifiedRegistryBump };

async function optionalText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function localPin(dir: string) {
  await assertStandaloneFiles(dir);
  if ((await optionalText(join(dir, 'gm.manifest.json'))) === null) throw new Error('the checkout is not a root game');
  return readStandalonePin(
    await optionalText(join(dir, VENDOR_PIN_PATH)),
    await optionalText(join(dir, CORE_RELEASE_SET_PATH)),
  );
}

async function registryDiagnosis(dir: string, integrity: ReadonlyMap<string, string>): Promise<void> {
  const report = await diagnose({ dir, verifiedRegistryIntegrity: integrity });
  const failures = report.findings.filter(({ severity }) => severity === 'error');
  if (failures.length) throw new Error(failures.map(({ path, detail }) => `${path}: ${detail}`).join('; '));
}

async function buildOptions(dir: string, workRoot: string, gitEnv: CommandOptions['env']): Promise<CommandOptions> {
  const home = join(workRoot, '.standalone-install-home');
  await mkdir(home, { recursive: true, mode: 0o700 });
  const cacheHome = gitEnv.XDG_CACHE_HOME ?? join(gitEnv.HOME ?? homedir(), '.cache');
  const env: Record<string, string> = {
    HOME: home,
    GIT_TERMINAL_PROMPT: '0',
    COREPACK_ENABLE_AUTO_PIN: '0',
    COREPACK_ENABLE_NETWORK: '0',
    // Keep the prepared pnpm available after replacing HOME.
    COREPACK_HOME: gitEnv.COREPACK_HOME ?? join(cacheHome, 'node', 'corepack'),
  };
  for (const key of ['PATH', 'TMPDIR', 'STACK', 'PNPM_HOME']) {
    const value = gitEnv[key];
    if (value !== undefined) env[key] = value;
  }
  return { cwd: dir, env };
}

export async function updateStandalone(input: {
  dir: string;
  workRoot: string;
  targetSha: string;
  bump: StandaloneBump;
  run: RunCommand;
  gitEnv: CommandOptions['env'];
}): Promise<void> {
  const { dir, bump, targetSha, run } = input;
  const pin = await localPin(dir);
  const options = await buildOptions(dir, input.workRoot, input.gitEnv);
  if (bump.mode === 'vendor') {
    if (pin.mode !== 'vendor' || pin.sha !== bump.sha) throw new Error('the checkout core pin moved before the bump');
    await verifyStandaloneVendoredLock(dir, pin.sha);
    const script = join(dir, 'scripts', 'bump-core.sh');
    if ((await realpath(script)) !== script) throw new Error('scripts/bump-core.sh must be a checkout file');
    const bumped = await run('bash', ['scripts/bump-core.sh', targetSha], options);
    if (bumped.code !== 0) throw new Error(`scripts/bump-core.sh failed (exit ${bumped.code})`);
    const updated = await localPin(dir);
    if (updated.mode !== 'vendor' || updated.sha !== targetSha)
      throw new Error('the vendor bump did not pin the target');
    await verifyStandaloneVendoredLock(dir, targetSha);
    return;
  }

  if (pin.mode !== 'registry' || JSON.stringify(pin.set) !== JSON.stringify(bump.set)) {
    throw new Error('the checkout release set moved before the bump');
  }
  const { currentIntegrities, target } = bump.verified;
  if (target.sha !== targetSha) throw new Error('the package release does not describe the target commit');
  await registryDiagnosis(dir, currentIntegrities);
  const profile = registryProfile({ registry: pin.set.registry, scope: pin.set.scope });
  const plan = await planSwitch({ dir, profile, versions: target.versions, coreSha: target.sha });
  await applySwitch(plan);
  const locked = await run('pnpm', ['install', '--lockfile-only', '--ignore-scripts', '--ignore-pnpmfile'], options);
  if (locked.code !== 0) throw new Error(`pnpm lockfile refresh failed (exit ${locked.code})`);
  await registryDiagnosis(dir, target.integrities);
}
