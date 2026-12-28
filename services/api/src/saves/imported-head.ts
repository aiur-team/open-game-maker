import { unpackImportedSave, type ImportedSave, type SaveRevision } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import { decodeImportedGzip, isImportedGzip } from './imported-gzip.js';

type Upload = {
  imported: boolean;
  reason: SaveRevision['reason'];
  branchId: string;
  saveSchemaVersion: number;
  migratedFromRevision: number | undefined;
  ifMatch: string | undefined;
};

/**
 * The imported bundle the head holds, for the compatibility check. Start over (#4310) is the one upload that may
 * replace a head that no longer unpacks: the player's explicit choice names the revision they saw, and it never
 * covers a head of another branch or of a newer save schema.
 */
export async function readImportedHead(
  head: SaveRevision,
  upload: Upload,
): Promise<{ previous?: ImportedSave; replacesUnreadable: boolean }> {
  if (!isImportedGzip(head.payload)) return { replacesUnreadable: false };
  try {
    const previous = await unpackImportedSave(await decodeImportedGzip(head.payload));
    return { previous, replacesUnreadable: false };
  } catch {
    const startsOver =
      upload.imported &&
      upload.reason !== 'migration' &&
      upload.migratedFromRevision === head.revision &&
      upload.ifMatch === String(head.revision) &&
      upload.branchId === head.branchId &&
      upload.saveSchemaVersion >= head.saveSchemaVersion;
    if (!startsOver) throw new HttpError(422, 'invalid_save');
    return { replacesUnreadable: true };
  }
}
