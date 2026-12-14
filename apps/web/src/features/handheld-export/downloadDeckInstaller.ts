export const DECK_INSTALLER_NAME = 'ogm-deck-install.desktop';

const originPlaceholder = '__OGM_ORIGIN__';

export async function downloadDeckInstaller(signal?: AbortSignal): Promise<number> {
  const { origin } = window.location;
  // The origin occupies one quoted Exec argument. Restrict it to URL characters
  // that have no Desktop Entry field-code or shell meaning.
  if (!/^https:\/\/[a-z\d.:[\]-]+$/i.test(origin)) {
    throw new Error('The Steam Deck installer needs an HTTPS app address.');
  }

  const response = await fetch(`/deck/${DECK_INSTALLER_NAME}`, { redirect: 'error', signal });
  if (!response.ok) throw new Error('The Steam Deck installer is unavailable.');

  const template = await response.text();
  signal?.throwIfAborted();
  if (!template.startsWith('[Desktop Entry]\n') || template.split(originPlaceholder).length !== 2) {
    throw new Error('The Steam Deck installer is unavailable.');
  }

  const installer = new Blob([template.replace(originPlaceholder, origin)], { type: 'application/octet-stream' });
  const href = URL.createObjectURL(installer);
  const link = document.createElement('a');
  link.href = href;
  link.download = DECK_INSTALLER_NAME;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
  return installer.size;
}
