/** Same shape as the contracts' uiLibraryPathSchema: one HTML file directly under ui-library/. */
const UI_LIBRARY_ENTRY = /^ui-library\/(?!\.)[^/\\?#%\p{Cc}]+\.html$/u;

/**
 * The document a bootstrapped frame opens, from the bootstrap's query: the game's index.html with only the supported
 * options, or the build's declared component gallery (the editor's UI pick). `base` is the document's folder.
 */
export function documentEntry(search: string, root: URL): { path: string; base: URL } {
  const bootstrap = new URLSearchParams(search);
  const gallery = bootstrap.get('uiLibrary');
  if (gallery && UI_LIBRARY_ENTRY.test(gallery)) return { path: gallery, base: new URL('.', new URL(gallery, root)) };
  const options = new URLSearchParams();
  if (bootstrap.get('frameObserver') === '2') options.set('frameObserver', '2');
  if (bootstrap.get('entryAudio') === 'hold') options.set('entryAudio', 'hold');
  const query = options.toString();
  return { path: `index.html${query ? `?${query}` : ''}`, base: root };
}
