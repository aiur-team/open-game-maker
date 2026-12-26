/** Editor changes that wait for the server, kept on this device: `<prefix><account>/<game>/<branch>/<lease>`. */
export const UNSAVED_EDITS = 'ogm.unsaved-edits.';

/** A half-written or unanswered message, kept in its tab: `ogm-message-draft:` and `ogm-message-key:`. */
const UNSENT_WORDS = 'ogm-message-';

/** They leave the device with the account. */
export function forgetUnsavedEdits(): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(UNSAVED_EDITS)) localStorage.removeItem(key);
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(UNSENT_WORDS)) sessionStorage.removeItem(key);
  } catch {
    /* Without storage nothing was kept. */
  }
}
