import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApprovedCapture, VIEWPORTS } from '@ogm/contracts';
import { putBlob } from '../blobs.js';
import { CommandError, type GmContext } from '../command.js';
import { inventoryGameSlug } from '../decision-inventory.js';
import { captureApprovedState } from './approved-state-capture.js';
import { buildFingerprint, verifyLocalBuild } from './parity-build.js';
import { cleanHead } from './run-provenance.js';
import { sha256 } from './scope.js';

export async function saveApprovedReference(
  ctx: GmContext,
  paths: { root: string; game: string; dist: string; out: string; config: string },
) {
  const { root, game, dist, out, config } = paths;
  const parsed = ApprovedCapture.safeParse(JSON.parse(await readFile(config, 'utf8')));
  if (!parsed.success) throw new CommandError(`invalid approved capture configuration: ${parsed.error.message}`);
  if (!ctx.blobRoot && !ctx.blobApi) throw new CommandError('approval reference requires the private blob store');
  const head = cleanHead(root);
  if (!head) throw new CommandError('commit the game source before capturing a reference');
  const build = await verifyLocalBuild(root, game, dist, head);
  if (!build.fingerprint) throw new CommandError(`reference build verification failed: ${build.error}`);
  const capture = parsed.data;
  const bytes = await captureApprovedState(ctx, dist, inventoryGameSlug(root, game), capture);
  if (cleanHead(root) !== head || buildFingerprint(dist) !== build.fingerprint)
    throw new CommandError('game source or build changed during reference capture');
  const digest = sha256(bytes);
  await putBlob(ctx, bytes, digest, 'image/png');
  await mkdir(out, { recursive: true });
  const { width, height } = VIEWPORTS[capture.viewport];
  const file = join(out, `${capture.screen}-reference-${width}x${height}.png`);
  await writeFile(file, bytes);
  return { ...capture, head, still: `sha256:${digest}` };
}
