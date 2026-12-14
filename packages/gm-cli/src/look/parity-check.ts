import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { PARITY_LIMITS, type ParityReport } from './parity-parts.js';
import type { Screen } from './screens.js';
import { cleanHead } from './run-provenance.js';
import { designFile } from './parity-design.js';
import { parityExceptions } from './parity-exceptions.js';
import { rejectSymlinkDirectories } from '../commands/capture/shell.js';
import { inventoryGameSlug } from '../decision-inventory.js';

/** The decisions file may live under the ignored review directory, so check its committed bytes explicitly. */
export function decisionsAtHead(root: string, game: string): boolean {
  try {
    const file = join(game, 'review', 'decisions.json');
    const path = relative(root, file).split(sep).join('/');
    return readFileSync(file).equals(
      execFileSync('git', ['show', `HEAD:${path}`], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }),
    );
  } catch {
    return false;
  }
}

/** Only a complete passing report for this exact revision and screen satisfies the gate. */
export async function parityCheck(root: string, game: string, screen: Screen): Promise<boolean> {
  let held: { slot: string; release(): void } | undefined;
  try {
    const directory = join(game, 'look', 'parity', screen.name);
    if (!existsSync(join(directory, 'parity.json'))) return false;
    const runtimeDir = join(directory, '.gm-parity');
    rejectSymlinkDirectories(join(runtimeDir, 'ogm-verify'));
    const lockFile = join(runtimeDir, 'ogm-verify', 'slot-0.lock');
    try {
      if (!lstatSync(lockFile).isFile()) return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const { acquireSlot } = await import('@ogm/gm-verify');
    held = await acquireSlot({ runtimeDir, slots: 1, waitMs: 5_000 });
    if (held.slot !== join(runtimeDir, 'ogm-verify', 'slot-0')) return false;
    const report = JSON.parse(
      readFileSync(join(game, 'look', 'parity', screen.name, 'parity.json'), 'utf8'),
    ) as ParityReport;
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    if (cleanHead(root) !== head || !decisionsAtHead(root, game)) return false;
    const hash = (path: string) =>
      createHash('sha256')
        .update(readFileSync(resolve(game, path)))
        .digest('hex');
    /* The report may only mask what the committed inventory excepts now: nothing refused, nothing added or dropped. */
    const slug = inventoryGameSlug(root, game);
    const recorded = parityExceptions(root, slug, screen.name, game === root);
    return (
      recorded.errors.length === 0 &&
      JSON.stringify(report.exceptions ?? []) === JSON.stringify(recorded.exceptions) &&
      report.version === 1 &&
      report.game === slug &&
      report.screen === screen.name &&
      report.head === head &&
      !!screen.source &&
      !!screen.target &&
      report.sourceHash === hash(screen.source) &&
      report.targetHash === hash(screen.target) &&
      report.buildVerified === true &&
      Array.isArray(report.errors) &&
      report.errors.length === 0 &&
      report.assets &&
      typeof report.assets === 'object' &&
      Object.keys(report.assets).length > 0 &&
      Object.entries(report.assets).every(
        ([path, digest]) =>
          createHash('sha256')
            .update(readFileSync(designFile(root, path)))
            .digest('hex') === digest,
      ) &&
      report.pass === true &&
      report.scenario === (screen.scenario ?? null) &&
      Array.isArray(report.frames) &&
      report.frames.length > 0 &&
      report.frames.every(
        (frame) =>
          frame.pass === true &&
          frame.sheet === `parity-${screen.name}-${frame.width}x${frame.height}.png` &&
          lstatSync(join(game, 'look', 'parity', screen.name, frame.sheet)).isFile() &&
          frame.sheetHash ===
            createHash('sha256')
              .update(readFileSync(join(game, 'look', 'parity', screen.name, frame.sheet)))
              .digest('hex') &&
          frame.image.pass === true &&
          Number.isFinite(frame.image.ssim) &&
          frame.image.ssim >= PARITY_LIMITS.ssim &&
          Number.isFinite(frame.image.meanColour) &&
          frame.image.meanColour <= PARITY_LIMITS.meanColour &&
          frame.parts &&
          Object.keys(frame.parts).length > 0 &&
          Object.values(frame.parts).every(
            (part) =>
              part.pass === true &&
              part.delta &&
              Object.values(part.delta).length === 4 &&
              Object.values(part.delta).every((d) => Number.isFinite(d) && Math.abs(d) <= PARITY_LIMITS.pixels) &&
              part.image?.pass === true &&
              Number.isFinite(part.image.ssim) &&
              part.image.ssim >= PARITY_LIMITS.ssim &&
              Number.isFinite(part.image.meanColour) &&
              part.image.meanColour <= PARITY_LIMITS.meanColour,
          ),
      )
    );
  } catch {
    return false;
  } finally {
    held?.release();
  }
}
