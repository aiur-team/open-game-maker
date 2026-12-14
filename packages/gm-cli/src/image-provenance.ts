import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import { ImageProvenance } from '@ogm/contracts';
import { z } from 'zod';

type ImageRecord = { kind?: unknown; out?: unknown; file?: unknown };
type ImageProvenanceValue = z.infer<typeof ImageProvenance>;
type WorkspaceFile = { absolute: string; relative: string };

function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function workspaceFile(root: string, cwd: string, path: string, message: string): WorkspaceFile {
  const absolute = realpathSync(resolve(cwd, path));
  const local = relative(root, absolute);
  if (!local || local === '..' || local.startsWith(`..${sep}`) || local.split(sep).includes('.gm'))
    throw new Error(message);
  return { absolute, relative: local.split(sep).join('/') };
}

function readGeneratedImage(
  root: string,
  recordPath: string,
  recordBytes: Buffer,
  invalidMessage: string,
): { image: WorkspaceFile; bytes: Buffer } {
  let record: ImageRecord;
  try {
    record = JSON.parse(recordBytes.toString('utf8')) as ImageRecord;
  } catch {
    throw new Error(invalidMessage);
  }
  if (record.kind !== 'image' || typeof record.out !== 'string' || typeof record.file !== 'string')
    throw new Error(invalidMessage);
  const image = workspaceFile(
    root,
    root,
    resolve(root, record.out, record.file),
    `image provenance source image is outside the workspace: ${recordPath}`,
  );
  return { image, bytes: readFileSync(image.absolute) };
}

export function createCompositeProvenance(
  root: string,
  cwd: string,
  compositePath: string,
  sourceRecordPath: string,
): { image: WorkspaceFile; provenance: ImageProvenanceValue } {
  const image = workspaceFile(
    root,
    cwd,
    compositePath,
    'image and source record must be inside the workspace outside .gm',
  );
  const source = workspaceFile(
    root,
    cwd,
    sourceRecordPath,
    'image and source record must be inside the workspace outside .gm',
  );
  const recordBytes = readFileSync(source.absolute);
  const generated = readGeneratedImage(
    root,
    source.relative,
    recordBytes,
    'source record is not an image-generation record',
  );
  const provenance = ImageProvenance.parse({
    source_record: source.relative,
    record_sha256: digest(recordBytes),
    source_image_sha256: digest(generated.bytes),
    image_sha256: digest(readFileSync(image.absolute)),
  });
  return { image, provenance };
}

export function verifyImageProvenance(
  root: string,
  imagePath: string,
  raw: unknown,
  sidecarRelative: string,
): ImageProvenanceValue {
  const checked = ImageProvenance.safeParse(raw);
  if (!checked.success) throw new Error(`invalid image provenance record: ${sidecarRelative}`);
  const image = workspaceFile(root, root, imagePath, 'review media must be inside the workspace');
  const source = workspaceFile(
    root,
    root,
    checked.data.source_record,
    `image provenance source is outside the workspace: ${sidecarRelative}`,
  );
  let recordBytes: Buffer;
  try {
    recordBytes = readFileSync(source.absolute);
  } catch {
    throw new Error(`invalid source image record: ${source.relative}`);
  }
  const generated = readGeneratedImage(
    root,
    source.relative,
    recordBytes,
    `invalid source image record: ${source.relative}`,
  );
  if (
    digest(readFileSync(image.absolute)) !== checked.data.image_sha256 ||
    digest(recordBytes) !== checked.data.record_sha256 ||
    digest(generated.bytes) !== checked.data.source_image_sha256
  )
    throw new Error(`image provenance changed: ${sidecarRelative}`);
  return checked.data;
}
