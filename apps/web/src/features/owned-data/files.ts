export type OwnedDataFile = { path: string; blob: Blob };
export type OwnedDataImportFile =
  | OwnedDataFile
  | {
      path: string;
      size: number;
      copyTo(write: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>): Promise<void>;
    };

export const MAX_OWNED_DATA_FILES = 10_000;
export const MAX_OWNED_DATA_FILE_BYTES = 4 * 1024 ** 3;
export const MAX_OWNED_DATA_PACK_BYTES = 8 * 1024 ** 3;

export function ownedDataFileSize(file: OwnedDataImportFile): number {
  return 'blob' in file ? file.blob.size : file.size;
}
