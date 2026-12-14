import { ownedDataPathSchema, ownedDataSchema, type OwnedDataDeclaration } from '@ogm/contracts/game';
import { BlobReader, ZipReader, type FileEntry } from '@zip.js/zip.js/lib/zip-core-native.js';

import { MAX_OWNED_DATA_FILES, MAX_OWNED_DATA_PACK_BYTES, type OwnedDataImportFile } from './files';
import { type OwnedDataPackInfo, type createOwnedDataStore } from './store';
import { validateOwnedData } from './validate';

// ZipReader loads the central directory in one read. Bound its allocation independently of streamed payloads.
const MAX_METADATA_BYTES = 16 * 1024 ** 2;
const MAX_ARCHIVE_BYTES = MAX_OWNED_DATA_PACK_BYTES + 2 * MAX_METADATA_BYTES;
const MAX_ARCHIVE_ENTRIES = 2 * MAX_OWNED_DATA_FILES; // Includes directory records.

export class OwnedDataZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OwnedDataZipError';
  }
}

class BoundedBlobReader extends BlobReader {
  override readUint8Array(index: number, length: number) {
    if (length > MAX_METADATA_BYTES) throw new OwnedDataZipError('The ZIP directory exceeds the size limit.');
    return super.readUint8Array(index, length);
  }
}

function streamedFile(entry: FileEntry): OwnedDataImportFile {
  const size = entry.uncompressedSize;
  return {
    path: entry.filename,
    size,
    async copyTo(write) {
      let written = 0;
      let sinkFailure: { error: unknown } | undefined;
      try {
        await entry.getData(
          new WritableStream<Uint8Array<ArrayBuffer>>({
            async write(chunk) {
              written += chunk.byteLength;
              if (written > size) throw new OwnedDataZipError('A ZIP file exceeds its declared size.');
              try {
                await write(chunk);
              } catch (error) {
                sinkFailure = { error };
                throw error;
              }
            },
          }),
        );
      } catch (error) {
        if (sinkFailure) throw sinkFailure.error;
        if (error instanceof OwnedDataZipError) throw error;
        // Archive errors from the library may include names or data supplied by the player.
        throw new OwnedDataZipError('A ZIP file is damaged or could not be unpacked.');
      }
      if (written !== size) throw new OwnedDataZipError('A ZIP file does not match its declared size.');
    },
  };
}

async function readZipFiles(reader: ZipReader<BlobReader>): Promise<OwnedDataImportFile[]> {
  const files: OwnedDataImportFile[] = [];
  let count = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      count += 1;
      if (count > MAX_ARCHIVE_ENTRIES) throw new OwnedDataZipError('The ZIP contains too many entries.');
      if (entry.encrypted || entry.diskNumberStart !== 0)
        throw new OwnedDataZipError('Choose an unencrypted ZIP in one file.');

      const fileType = (entry.unixMode ?? 0) & 0o170000;
      if (entry.symlink || (fileType !== 0 && fileType !== (entry.directory ? 0o040000 : 0o100000)))
        throw new OwnedDataZipError('The ZIP contains an unsupported file type.');
      const path = entry.directory && entry.filename.endsWith('/') ? entry.filename.slice(0, -1) : entry.filename;
      if (!ownedDataPathSchema.safeParse(path).success || /^[a-z]:/iu.test(path))
        throw new OwnedDataZipError('The ZIP contains an invalid path.');
      if (entry.directory) continue;
      if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)
        throw new OwnedDataZipError('The ZIP uses an unsupported compression method.');
      // Finder stores AppleDouble sidecars beside the game folder in a separate metadata tree.
      if (path.startsWith('__MACOSX/') && path.slice(path.lastIndexOf('/') + 1).startsWith('._')) continue;
      if (files.length >= MAX_OWNED_DATA_FILES) throw new OwnedDataZipError('The ZIP contains too many files.');
      files.push(streamedFile(entry));
    }
  } catch (error) {
    if (error instanceof OwnedDataZipError) throw error;
    throw new OwnedDataZipError('The ZIP is damaged or could not be opened.');
  }
  return files;
}

/** The caller confirms provenance before opening the ZIP and guards the current signed-in session. */
export async function importOwnedDataZip(
  archive: Blob,
  declaration: OwnedDataDeclaration,
  store: Pick<ReturnType<typeof createOwnedDataStore>, 'importPack'>,
  checkSession?: () => void,
): Promise<OwnedDataPackInfo> {
  checkSession?.();
  declaration = ownedDataSchema.parse(declaration);
  if (!declaration.accepts.includes('zip')) throw new OwnedDataZipError('Choose a supported file or folder instead.');
  if (archive.size > MAX_ARCHIVE_BYTES) throw new OwnedDataZipError('The ZIP exceeds the size limit.');
  const reader = new ZipReader(new BoundedBlobReader(archive), {
    strictness: 'strict',
    checkCrc32: true,
    checkOverlappingEntry: true,
    useWebWorkers: false,
  });
  try {
    const { edition, files } = await validateOwnedData(await readZipFiles(reader), declaration);
    checkSession?.();
    return await store.importPack({
      packId: declaration.id,
      requiredPaths: declaration.detect.map(({ path }) => path),
      provenance: 'player-confirmed',
      edition,
      files,
    });
  } finally {
    await reader.close();
  }
}
