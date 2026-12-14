/** Construct a same-origin URL only for a valid content ID. */
export function blobUrl(id: string | null | undefined): string | undefined {
  return id && /^sha256:[0-9a-f]{64}$/u.test(id) ? `/blobs/sha256/${id.slice(7)}` : undefined;
}
