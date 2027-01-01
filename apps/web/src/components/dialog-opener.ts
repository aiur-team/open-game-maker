/** Who asked for a window whose script is still on its way: by the time its dialog is there, they may be hidden. */
let opener: HTMLElement | null = null;

const focused = () => document.activeElement as HTMLElement | null;

/** Notes who has the focus as the wait begins. */
export function noteOpener(): void {
  opener = focused();
}
export function forgetOpener(): void {
  opener = null;
}

/** Who gets the focus back from a dialog that opens now. */
export const dialogOpener = () => opener ?? focused();
