import { DEFAULT_SCOPE, loadWorkspace, registryProfile, runCommand, stagePackage } from '@ogm/core-release';

/**
 * Builds one package of a local checkout (an instance's shared repository or core) and stages it as a pin would pack it.
 * This runs the checkout's own build, so the caller names it, never a game.
 */
export async function stageLocalPackage(from: string, name: string, stagingRoot: string): Promise<string> {
  const packages = [...(await loadWorkspace(from, runCommand)).packages.values()];
  const pkg = packages.find((entry) => entry.name === name);
  if (!pkg) throw new Error(`${from} has no package ${name}`);
  const build = await runCommand('pnpm', ['--filter', `${name}...`, 'run', 'build'], { cwd: from, env: {} });
  if (build.code !== 0)
    throw new Error(`${name} does not build: ${`${build.stdout}\n${build.stderr}`.trim().slice(-1500)}`);
  const staged = await stagePackage({
    pkg,
    profile: registryProfile({ scope: DEFAULT_SCOPE }),
    names: new Map(packages.map((entry) => [entry.name, entry.name])),
    versions: new Map(packages.map((entry) => [entry.name, entry.version])),
    stagingRoot,
  });
  return staged.dir;
}
