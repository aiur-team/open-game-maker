import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CommandError } from '../command.js';
import { describeBudget, packPak } from './pack.js';
import { smokePak } from './smoke.js';

type CheckName = 'handheld export' | 'handheld pak' | 'handheld smoke';
type Options = {
  snapshot: string;
  scratch: string;
  checkout: string;
  slug: string;
  ogmrt: string;
  exportBundle(out: string, args: string[]): void | Promise<void>;
  passCheck(name: CheckName): void;
  failCheck(name: CheckName): Promise<void>;
  warn(message: string): void;
};

/** Produce the device artifact outside the tested dist, then add it to the upload snapshot. */
export async function stageMiniForPublish(options: Options): Promise<void> {
  const manifest: unknown = JSON.parse(await readFile(join(options.snapshot, 'manifest.json'), 'utf8'));
  const { sdk, portable } = manifest as { sdk?: unknown; portable?: { targets?: unknown } };
  if (!Array.isArray(portable?.targets) || !portable.targets.includes('mini')) return;

  async function step<T>(name: CheckName, work: () => Promise<T>) {
    try {
      const result = await work();
      options.passCheck(name);
      return result;
    } catch (error) {
      await options.failCheck(name);
      throw new CommandError(`${name} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const exportRoot = await mkdtemp(join(options.checkout, '.gm-handheld-export-'));
  let staged: string | undefined;
  try {
    staged = await mkdtemp(join(options.scratch, '.gm-handheld-pak-'));
    const out = join(exportRoot, 'bundle');
    // The staged package stays private. The export API checks the requested distribution rights on the published build.
    await step('handheld export', async () =>
      options.exportBundle(out, ['export', '--profile', 'mini', '--out', out, '--stage-for-publish']),
    );
    const handheld = join(staged, 'handheld');
    const file = join(handheld, `${options.slug}-mini.ogmpak`);
    await step('handheld pak', async () => {
      if (typeof sdk !== 'string') throw new Error('The production manifest is missing its SDK version');
      await mkdir(handheld);
      const { manifest, pakSha256, pakBytes, largest, verdict } = await packPak(out, file, { slug: options.slug, sdk });
      if (verdict.level === 'warn') options.warn(describeBudget(verdict, manifest.sizeBytes, largest));
      await writeFile(`${file}.json`, `${JSON.stringify({ ...manifest, pakSha256, pakBytes })}\n`, { flag: 'wx' });
    });
    await step('handheld smoke', async () => {
      await smokePak(file, options.ogmrt);
      await rename(handheld, join(options.snapshot, 'handheld'));
    });
  } finally {
    await rm(exportRoot, { recursive: true, force: true });
    if (staged) await rm(staged, { recursive: true, force: true });
  }
}
