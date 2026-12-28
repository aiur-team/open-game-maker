/*
 * A first visit to the title has one connection for everything. The menu and its logo come first, then the rest of the
 * app, then the music and the town. Every other start opens both gates at once.
 */
const LONGEST_WAIT_MS = 10_000;

function gate(closed: boolean): { open: () => void; opened: Promise<void> } {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
    if (!closed) resolve();
  });
  return { open, opened };
}

const startsOnTitle = location.pathname === '/';
const shown = gate(startsOnTitle);
const loaded = gate(startsOnTitle);
// A logo that never loads, or a title that never shows, must not hold back the rest.
if (startsOnTitle) setTimeout(shown.open, LONGEST_WAIT_MS);

export const markTitleShown = shown.open;
export const titleShown = shown.opened;
export const markAppLoaded = loaded.open;
export const appLoaded = loaded.opened;
