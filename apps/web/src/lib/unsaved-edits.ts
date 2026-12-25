/** Editor changes that wait for the server, kept on this device: `<prefix><account>/<game>/<branch>/<lease>`. */
export const UNSAVED_EDITS = 'ogm.unsaved-edits.';

/** They leave the device with the account. */
export function forgetUnsavedEdits(): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(UNSAVED_EDITS)) localStorage.removeItem(key);
  } catch {
    /* Without storage nothing was kept. */
  }
}
