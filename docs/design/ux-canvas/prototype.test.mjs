// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

function prototype(board, initialRole = 'maker') {
  const doc = document.implementation.createHTMLDocument();
  doc.documentElement.dataset.proto = board;
  const create = doc.createElement.bind(doc);
  let navigated;
  let role = initialRole;
  doc.createElement = (tag) => {
    const element = create(tag);
    if (tag === 'a')
      element.click = () => {
        navigated = element.getAttribute('href');
      };
    return element;
  };
  const source = readFileSync(resolve('docs/design/ux-canvas/project/proto.js'), 'utf8');
  const storage = {
    getItem: () => role,
    setItem: (_key, value) => {
      role = value;
    },
  };
  new Function('document', 'location', 'Element', 'MutationObserver', 'sessionStorage', source)(
    doc,
    { pathname: `/project/${board}.dc.html` },
    Element,
    MutationObserver,
    storage,
  );
  return {
    doc,
    get navigated() {
      return navigated;
    },
    get role() {
      return role;
    },
  };
}

const click = (element) => element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

it('keeps internal links in the prototype while preserving canvas link behavior', () => {
  const p = prototype('V2CellarArenaLandscape');
  const link = p.doc.createElement('a');
  link.href = 'V2SceneNew.dc.html?from=editor';
  link.target = '_blank';
  p.doc.body.append(link);
  expect(click(link)).toBe(false);
  expect(p.navigated).toBe('V2SceneNew.dc.html?from=editor');
  expect(link.target).toBe('_blank');

  link.href = 'NgFonts.html?from=sound#next';
  link.target = '';
  expect(click(link)).toBe(false);
  expect(p.navigated).toBe('NgFonts.dc.html?from=sound#next');

  link.href = 'https://example.com/V2SceneNew.dc.html';
  link.target = '_blank';
  expect(click(link)).toBe(true);
  expect(p.navigated).toBe('NgFonts.dc.html?from=sound#next');

  link.href = 'V2SceneNew.dc.html';
  p.doc.documentElement.setAttribute('data-dc-canvas', '');
  expect(click(link)).toBe(true);
  expect(p.navigated).toBe('NgFonts.dc.html?from=sound#next');
});

it('dismisses the landscape sound prompt without leaving the board', () => {
  const p = prototype('TitleSoundLandscape');
  const prompt = p.doc.createElement('button');
  prompt.className = 'tap-sound';
  p.doc.body.append(prompt);
  expect(click(prompt)).toBe(false);
  expect(prompt.style.display).toBe('none');
  expect(p.navigated).toBeUndefined();
});

it('opens a landscape game and resets the maker role when playing', () => {
  const p = prototype('GamesLandscape', 'player');
  const game = p.doc.createElement('button');
  game.className = 'art';
  p.doc.body.append(game);
  click(game);
  expect(p.navigated).toBe('GamesOpenPlayer.dc.html');

  const play = p.doc.createElement('a');
  play.setAttribute('aria-label', 'Play Goblin Cellar');
  play.href = 'PlayView.dc.html';
  p.doc.body.append(play);
  click(play);
  expect(p.navigated).toBe('PlayView.dc.html');
  expect(p.role).toBe('maker');
});

it.each([
  ['NgFontsLandscape', 'NgSoundA'],
  ['NgSoundALandscape', 'NgLogo'],
  ['NgLogoLandscape', 'NewGameChat'],
])('keeps the same Next flow on %s', (board, target) => {
  const p = prototype(board);
  const next = p.doc.createElement('a');
  next.setAttribute('aria-label', 'Next');
  p.doc.body.append(next);
  click(next);
  expect(p.navigated).toBe(target + '.dc.html');
});

it('does not offer maker-only landscape games to a player', () => {
  const p = prototype('Games', 'player');
  const landscape = p.doc.querySelector('nav[aria-label="Screen size"] a[aria-label="Phone landscape"]');
  expect(landscape).toBeNull();
});
