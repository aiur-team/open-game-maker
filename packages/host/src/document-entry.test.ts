import { describe, expect, it } from 'vitest';
import { documentEntry } from './document-entry.js';

const root = new URL('https://games.example.test/frame-bootstrap/game/build/');

describe('documentEntry', () => {
  it.each([
    ['', 'index.html'],
    ['?frameObserver=2&entryAudio=hold&token=secret', 'index.html?frameObserver=2&entryAudio=hold'],
    ['?frameObserver=1&entryAudio=play', 'index.html'],
    ['?uiLibrary=ui-library%2F..%2Findex.html', 'index.html'],
    ['?uiLibrary=src%2Fgame.html', 'index.html'],
    ['?uiLibrary=ui-library%2F.hidden.html', 'index.html'],
    ['?uiLibrary=ui-library%2Fdeep%2Fpage.html', 'index.html'],
  ])('opens the game document for %s', (search, path) => {
    expect(documentEntry(search, root)).toEqual({ path, base: root });
  });

  it("opens a build's declared gallery with its own folder as the base", () => {
    const entry = documentEntry('?uiLibrary=ui-library%2FStates.dc.html&frameObserver=2', root);
    expect(entry.path).toBe('ui-library/States.dc.html');
    expect(new URL('assets/chip.png', entry.base).href).toBe(`${root.href}ui-library/assets/chip.png`);
  });
});
