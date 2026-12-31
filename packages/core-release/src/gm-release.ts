import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GM_CLI, packGm } from './gm-package.js';
import { ReleaseError, releaseOrder, type Workspace } from './graph.js';
import type { RegistryProfile } from './profile.js';
import { planRelease, type ReleasePlan } from './publish.js';
import { DEFAULT_ROOTS } from './roots.js';
import type { RunCommand } from './run.js';

type ReleaseInput = {
  readonly workspace: Workspace;
  readonly profile: RegistryProfile;
  readonly coreSha: string;
  readonly run: RunCommand;
  readonly repository?: string;
};

/**
 * Everything a publish run sends, `gm` last. `gm` bundles what it imports, so only the packages a game installs are
 * published beside it.
 */
export async function planPublish(
  input: ReleaseInput & { readonly roots?: readonly string[] },
): Promise<{ plan: ReleasePlan; stagingRoot: string }> {
  const { workspace, roots = [...DEFAULT_ROOTS, ...(workspace.packages.has(GM_CLI) ? [GM_CLI] : [])] } = input;
  const games = roots.filter((name) => name !== GM_CLI);
  const order = releaseOrder(workspace, games).map((pkg) => pkg.name);
  const stagingRoot = await mkdtemp(join(tmpdir(), 'core-release-stage-'));
  const outDir = await mkdtemp(join(tmpdir(), 'core-release-pack-'));
  const plan = await planRelease({ ...input, order, stagingRoot, outDir });
  const gm = roots.includes(GM_CLI) ? [await packGm({ ...input, outDir })] : [];
  return { plan: { ...plan, entries: [...plan.entries, ...gm] }, stagingRoot };
}

/** Writes `gm.tgz` and its checksum for a GitHub release; returns the line that describes them. */
export async function writeInstallFile(input: ReleaseInput & { readonly out?: string }): Promise<string> {
  const { out } = input;
  if (out === undefined) throw new ReleaseError('files needs --out <dir>');
  await mkdir(out, { recursive: true });
  const gm = await packGm({ ...input, outDir: out });
  const sha256 = createHash('sha256')
    .update(await readFile(gm.tarball))
    .digest('hex');
  await writeFile(join(out, 'SHA256SUMS'), `${sha256}  gm.tgz\n`);
  return `${gm.name}@${gm.version} — ${gm.bytes} bytes — sha256 ${sha256}`;
}
