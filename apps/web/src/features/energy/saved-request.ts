// The request a Limit reached refusal turned away (#2255), kept on this device per conversation so the creator can
// resend it once agents start again.
export type SavedRequest = { text: string; resetsAt: string };

const key = (scope: string) => `ogm.limit-request.${scope}`;

export function saveRefusedRequest(scope: string, request: SavedRequest): void {
  try {
    localStorage.setItem(key(scope), JSON.stringify(request));
  } catch {
    /* Private mode or a full store: the sheet still shows the request for this visit. */
  }
}

export function readSavedRequest(scope: string): SavedRequest | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key(scope)) ?? 'null') as Partial<SavedRequest> | null;
    return typeof value?.text === 'string' && typeof value.resetsAt === 'string'
      ? { text: value.text, resetsAt: value.resetsAt }
      : undefined;
  } catch {
    return undefined;
  }
}

export function clearSavedRequest(scope: string): void {
  try {
    localStorage.removeItem(key(scope));
  } catch {
    /* Nothing stored. */
  }
}
