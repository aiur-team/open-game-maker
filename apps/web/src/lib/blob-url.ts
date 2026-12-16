import { apiUrl } from './api/origin';

/** Construct a blob URL only for a valid content ID. */
export function blobUrl(id: string | null | undefined): string | undefined {
  return id && /^sha256:[0-9a-f]{64}$/u.test(id) ? apiUrl(`/blobs/sha256/${id.slice(7)}`) : undefined;
}
