// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

const project = resolve('docs/design/ux-canvas/project');
const runtime = readFileSync(resolve(project, 'support.js'), 'utf8');

function preview(file, props = {}, connectedDoc) {
  const parser = new DOMParser();
  const location = new URL(file, 'https://preview.test/project/');
  const parsed = parser.parseFromString(
    readFileSync(resolve(project, '..', '.' + location.pathname), 'utf8'),
    'text/html',
  );
  const doc = connectedDoc ?? parsed;
  if (connectedDoc) {
    doc.head.replaceChildren(...parsed.head.childNodes);
    doc.body.replaceChildren(...parsed.body.childNodes);
  }
  const script = doc.querySelector('[data-dc-script]');
  const spec = JSON.parse(script.getAttribute('data-props'));
  for (const [name, value] of Object.entries(props)) {
    spec[name].default = value;
  }
  script.setAttribute('data-props', JSON.stringify(spec));
  class LocalRequest {
    open(_method, path) {
      this.path = new URL(path, location).pathname;
    }
    send() {
      this.responseText = readFileSync(resolve(project, '..', '.' + this.path), 'utf8');
      this.onload?.();
    }
  }
  const start = new Function('window', 'document', 'location', 'XMLHttpRequest', 'DOMParser', runtime);
  // Component scripts are compiled with new Function and read the outer browser location.
  window.history.replaceState(null, '', location.pathname + location.search);
  start({}, doc, location, LocalRequest, DOMParser);
  if (doc.readyState === 'loading') doc.dispatchEvent(new Event('DOMContentLoaded'));
  return doc.querySelector('x-dc');
}

it('labels the game menu and the copies artboard as Forks', () => {
  const menu = preview('EditMenu.dc.html');
  const fork = Array.from(menu.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Forks');
  expect(fork).toBeDefined();
  const destination = { href: '' };
  const interactions = readFileSync(resolve(project, 'menu-preview.js'), 'utf8');
  new Function('document', 'location', interactions)(menu.ownerDocument, destination);
  fork?.click();
  expect(destination.href).toBe('Forks.dc.html');
  const settings = preview('AccessEntry.dc.html');
  expect(settings.querySelector('a[href="Forks.dc.html"] .t')?.textContent.trim()).toBe('Forks');
  const exportSettings = preview('ExportMore.dc.html');
  expect(exportSettings.querySelector('a[href="Forks.dc.html"] .t')?.textContent.trim()).toBe('Forks');
  const forks = preview('Forks.dc.html');
  expect(forks.querySelector('.sec .cap')?.textContent.trim()).toBe('Forks 2');
  expect(forks.querySelector('button.btn.new')?.textContent.trim()).toBe('Fork this game');
});

it('keeps Forks and Catalogue reachable from the editor menu', () => {
  const menu = preview('EditMenu.dc.html');
  const destination = { href: '' };
  const interactions = readFileSync(resolve(project, 'menu-preview.js'), 'utf8');
  new Function('document', 'location', interactions)(menu.ownerDocument, destination);

  Array.from(menu.querySelectorAll('button'))
    .find((button) => button.textContent.trim() === 'Forks')
    .click();
  expect(destination.href).toBe('Forks.dc.html');
  menu.querySelector('button[aria-label="More"]').click();
  const catalogue = Array.from(menu.querySelectorAll('a')).find((link) => link.textContent.trim() === 'Catalogue');
  expect(catalogue?.getAttribute('href')).toBe('ABCatalogue.dc.html');
});

it('keeps the editor prototype hotspots attached to the current artboards', () => {
  const { links } = JSON.parse(readFileSync(resolve(project, 'prototype-links.json'), 'utf8'));
  const boards = [
    'V2CellarArena',
    'V2NavCollapsed',
    'V2CellarSound',
    'V2SettingsArena',
    'V2SettingsMap',
    'V2PlaceDrag',
    'V2PlaceDrop',
    'V2PlaceEdit',
    'V2SceneNew',
    'V2SceneFloors',
    'V2SceneCrypt',
    'V2SceneSettings',
    'V2ScenePool',
    'V2BlobsSound',
  ];
  const missing = [];
  for (const board of boards) {
    const root = preview(board + '.dc.html');
    for (const hotspot of links[board] ?? []) {
      if (!hotspot.sel) continue;
      const matched = Array.from(root.querySelectorAll(hotspot.sel)).some((element) => {
        const text = element.textContent.replace(/\s+/g, ' ').trim();
        return (
          (hotspot.text == null || text === hotspot.text) &&
          (hotspot.textStart == null || text.startsWith(hotspot.textStart))
        );
      });
      if (!matched) missing.push(`${board}: ${hotspot.sel}`);
    }
  }
  expect(missing).toEqual([]);
});

it('matches explicit prototype hotspots on the current screens', () => {
  const { screens, links } = JSON.parse(readFileSync(resolve(project, 'prototype-links.json'), 'utf8'));
  const boards = new Set(screens.flatMap((screen) => [screen.board, ...Object.values(screen.variants ?? {})]));
  const missing = [];
  for (const board of boards) {
    if (!links[board]) continue;
    const root = preview(board + '.dc.html');
    const more = root.querySelector('button[aria-label="More"]');
    if (more) {
      const interactions = readFileSync(resolve(project, 'menu-preview.js'), 'utf8');
      new Function('document', 'location', interactions)(root.ownerDocument, { href: '' });
      more.click();
    }
    for (const hotspot of links[board]) {
      if (!hotspot.sel) continue;
      const matched = Array.from(root.querySelectorAll(hotspot.sel)).some((element) => {
        const text = element.textContent.replace(/\s+/g, ' ').trim();
        return (
          (hotspot.text == null || text === hotspot.text) &&
          (hotspot.textStart == null || text.startsWith(hotspot.textStart))
        );
      });
      if (!matched) missing.push(`${board}: ${hotspot.sel} ${hotspot.text ?? hotspot.textStart ?? ''}`);
    }
  }
  expect(missing).toEqual([]);
});

it.each([
  ['NgFontsLandscape', 'NgSoundA'],
  ['NgSoundALandscape', 'NgLogo'],
  ['NgLogoLandscape', 'NewGameChat'],
])('%s follows the current Next flow', (board, target) => {
  const root = preview(board + '.dc.html');
  const doc = root.ownerDocument;
  const create = doc.createElement.bind(doc);
  let destination;
  doc.createElement = (tag) => {
    const element = create(tag);
    if (tag === 'a')
      element.click = () => {
        destination = element.getAttribute('href');
      };
    return element;
  };
  const prototype = readFileSync(resolve(project, 'proto.js'), 'utf8');
  const storage = { getItem: () => null, setItem: () => {} };
  new Function('document', 'location', 'Element', 'MutationObserver', 'sessionStorage', prototype)(
    doc,
    { pathname: `/project/${board}.dc.html` },
    Element,
    MutationObserver,
    storage,
  );
  const next = root.querySelector('[aria-label="Next"]');
  expect(next).not.toBeNull();
  next.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(destination).toBe(target + '.dc.html');
});

it.each([
  ['ExportDeviceLandscape', 'Miyoo Mini Flip', 'ExportCheckLandscape'],
  ['ExportCheckLandscape', 'Download · 1.8 MB', 'ExportDoneLandscape'],
  ['ExportCheckDesktop', 'Download · 1.8 MB', 'ExportDoneDesktop'],
  ['ExportDoneLandscape', 'Download again', 'ExportDoneLandscape'],
  ['ExportDoneDesktop', 'Download again', 'ExportDoneDesktop'],
])('%s opens the expected preview from %s', (board, label, target) => {
  const links = preview(board + '.dc.html').querySelectorAll('a[href]');
  const link = Array.from(links).find((element) => element.textContent.trim() === label);
  expect(link?.getAttribute('href')).toBe(target + '.dc.html');
});

it.each([
  ['ExportCheckLandscape', 'ExportDeviceLandscape'],
  ['ExportDone', 'Export'],
  ['ExportDoneLandscape', 'ExportCheckLandscape'],
  ['ExportDoneDesktop', 'ExportCheckDesktop'],
  ['ExportDeckDone', 'ExportDeck'],
])('%s goes back to %s', (board, target) => {
  const back = preview(board + '.dc.html').querySelector('a[aria-label="Back"]');
  expect(back?.getAttribute('href')).toBe(target + '.dc.html');
});

it.each(['phone', 'landscape', 'desktop'])('shows the selected card system in the %s check', (layout) => {
  const root = preview('Export.dc.html', { firmware: 'minui', layout });
  expect(root.querySelector('[aria-label="Card system: MinUI"] .v')?.textContent).toBe('MinUI');
});

it('identifies the MinUI zip and launch instruction in the install guide', () => {
  const root = preview('Export.dc.html', { firmware: 'minui', step: 'done' });
  expect(root.textContent).toContain('blobs-vs-blocks-1.4.0-minui-personal.zip');
  expect(root.querySelector('.gd .pic svg text')?.textContent).toBe('Tools');
  expect(root.textContent).toContain('Open Tools → OGM');
});

it('keeps Credits a placeholder in the More preview', () => {
  const root = preview('GameMore.dc.html');
  expect(Array.from(root.querySelectorAll('button:disabled'), (button) => button.textContent.trim())).toContain(
    'Credits',
  );
});

it('links only the save slot represented by the history preview', () => {
  const root = preview('Saves.dc.html');
  const links = root.querySelectorAll('.sv .open[href]');
  expect(Array.from(links, (link) => link.getAttribute('aria-label'))).toEqual(['Open the save from Today, 09:10']);
});

it.each(['phone', 'landscape'])('uses one divided card for all save slots in %s', (layout) => {
  const root = preview('Saves.dc.html', { layout });
  expect(root.querySelectorAll('.ulist > .u.sv')).toHaveLength(4);
  expect(root.querySelectorAll('.ulist .sv .act[disabled]')).toHaveLength(1);
});

it('links only the message represented by the open mail preview', () => {
  const root = preview('AdminMail.dc.html');
  const links = root.querySelectorAll('.mail .ulist a[href]');
  expect(Array.from(links, (link) => link.textContent.trim())).toEqual([
    expect.stringContaining('Kevin invited you to play Dusk Helm'),
  ]);
  expect(links[0].getAttribute('href')).toBe('AdminMailOpen.dc.html');
});

it('links only Kim to the member detail preview', () => {
  const root = preview('Admin.dc.html');
  const links = root.querySelectorAll('.ulist a.u[href]');
  expect(Array.from(links, (link) => [link.querySelector('.t')?.textContent, link.getAttribute('href')])).toEqual([
    ['Kim', 'UserType.dc.html'],
  ]);
});

it.each([
  ['AdminImportDone', 'Open game'],
  ['ScoreClaimed', 'Scores'],
])('keeps %s from opening an unrelated game via %s', (board, label) => {
  const root = preview(board + '.dc.html');
  const action = Array.from(root.querySelectorAll('.btn')).find((element) => element.textContent.trim() === label);
  expect(action?.matches('button:disabled')).toBe(true);
});

// Kevin 2026-12-12: every export starts from the game's settings cog on the games list, never inside the game.
it('opens Download from the game settings sheet and not from the in-game More page', () => {
  const settings = preview('ExportMore.dc.html');
  const download = Array.from(settings.querySelectorAll('a.u')).find(
    (a) => a.querySelector('.t')?.textContent === 'Download',
  );
  expect(download?.getAttribute('href')).toBe('ExportDevice.dc.html');
  const more = preview('GameMore.dc.html');
  expect(more.textContent).not.toContain('Download');
});

it('keeps the player in player settings throughout the download flow', () => {
  const game = preview('GamesOpenPlayer.dc.html');
  const settings = preview(game.querySelector('[aria-label="Blobs VS Blocks settings"]').getAttribute('href'));
  expect(Array.from(settings.querySelectorAll('a.u .t'), (t) => t.textContent)).toEqual(['Download']);
  expect(settings.querySelector('[aria-label="Close"]').getAttribute('href')).toBe('GamesOpenPlayer.dc.html');

  const device = preview(settings.querySelector('a.u').getAttribute('href'));
  expect(device.querySelector('[aria-label="Back"]').getAttribute('href')).toBe('ExportMorePlayer.dc.html');
  const check = preview(device.querySelector('a.opt').getAttribute('href'));
  expect(check.querySelector('[aria-label="Close"]').getAttribute('href')).toBe('GamesOpenPlayer.dc.html');
  const done = preview(check.querySelector('a.btn.go').getAttribute('href'));
  expect(done.querySelector('a.btn.go').getAttribute('href')).toBe('GamesOpenPlayer.dc.html');
});

it('returns to the owner settings sheet that opened the device picker', () => {
  const settings = preview('AccessEntry.dc.html');
  const download = Array.from(settings.querySelectorAll('a.row')).find(
    (a) => a.querySelector('.t')?.textContent === 'Download',
  );
  const device = preview(download.getAttribute('href'));
  expect(device.querySelector('[aria-label="Back"]').getAttribute('href')).toBe('AccessEntry.dc.html');
});

it.each([
  ['Export.dc.html', 'Licensed for publishing', 'ExportDone.dc.html'],
  ['ExportBlocked.dc.html', 'Personal use only', 'ExportDone.dc.html?exportRights=personal'],
  ['ExportPersonal.dc.html', 'Personal use only', 'ExportDone.dc.html?exportFrom=player&exportRights=personal'],
])('tells the player what the licences allow on %s, with Download always open', (file, status, done) => {
  // Kevin 2026-12-12: personal use is not a choice; the game states it from the asset licences, icon plus words.
  const root = preview(file);
  expect(root.querySelector('input[type="checkbox"]')).toBeNull();
  const row = root.querySelector('.lic[role="status"]');
  expect(row?.textContent).toContain(status);
  expect(row.querySelector('.lic-ic svg')).not.toBeNull();
  if (status === 'Personal use only') {
    expect(row.textContent).toContain('Some assets are not licensed for publishing or resale');
  }
  const download = Array.from(root.querySelectorAll('.btn')).find((b) => b.textContent.includes('Download'));
  expect(download.matches('a[href]')).toBe(true);
  expect(download.getAttribute('href')).toBe(done);
});

it('keeps the personal-use status and player context when going back after a download', () => {
  const blocked = preview('ExportBlocked.dc.html?exportFrom=player');
  const done = preview(blocked.querySelector('a.btn.go').getAttribute('href'));
  const check = preview(done.querySelector('[aria-label="Back"]').getAttribute('href'));
  expect(check.querySelector('.lic[role="status"]').textContent).toContain('Personal use only');
  expect(check.querySelector('[aria-label="Close"]').getAttribute('href')).toBe('GamesOpenPlayer.dc.html');
});

it('says nearby play runs over Wi-Fi', () => {
  expect(preview('PlayerNearby.dc.html').querySelector('.pl-body .cap')?.textContent).toContain('Wi-Fi');
});

it.each(['Player.dc.html', 'PlayerLibrary640.dc.html'])('ships all library logos for %s', (file) => {
  const root = preview(file);
  const logos = Array.from(root.querySelectorAll('.lst .lg img'));
  expect(logos.map((logo) => logo.alt)).toEqual(['Blobs VS Blocks', 'Goblin Cellar', 'Dusk Helm', 'Restore Bound']);
  for (const logo of logos) {
    const path = new URL(logo.getAttribute('src'), 'https://preview.test/project/').pathname;
    expect(existsSync(resolve(project, '..', '.' + path)), logo.alt).toBe(true);
  }
});

it.each(['PlayerScoreQR.dc.html', 'PlayerScoreQR640.dc.html'])('offers the phone claim preview from %s', (file) => {
  const root = preview(file);
  expect(root.querySelector('svg.qr[aria-label="Sample claim code"] path')).not.toBeNull();
  const claim = root.querySelector('a.hs-cap[href]');
  expect(claim?.getAttribute('href')).toBe('ScoreClaim.dc.html');
  expect(preview(claim.getAttribute('href')).textContent).toContain('Claim');
});

it('joins the rims of Activity rows and leaves game covers outside the card list rules', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(project, 'glass.css'), 'utf8');
  document.head.append(style);
  try {
    const rules = Array.from(style.sheet.cssRules).filter((rule) => rule.style);
    const collapse = rules.find((rule) => rule.style.getPropertyValue('margin-top').includes('--lgap'));
    expect(preview('Games.dc.html').querySelectorAll('.list > .unit').length).toBeGreaterThan(1);
    expect(preview('Games.dc.html').querySelector(collapse.selectorText)).toBeNull();

    const section = rules.find((rule) => rule.selectorText === '.sec');
    expect(section.style.getPropertyValue('--lgap').trim()).toBe('8px');
    expect(section.style.getPropertyValue('gap')).toBe('var(--lgap)');

    const middleRim = rules.find((rule) => rule.style.getPropertyValue('clip-path') === 'inset(1px 0)');
    expect(middleRim?.selectorText).toBeDefined();
    const activity = preview('Activity.dc.html');
    expect(activity.querySelector(middleRim.selectorText.replace(/::after$/, ''))).not.toBeNull();
  } finally {
    style.remove();
  }
});

it.each(['NgLogo.dc.html', 'NgLogoLandscape.dc.html', 'NgLogoDesktop.dc.html'])(
  'adds font feedback without leaving the logo chat on %s',
  (file) => {
    const root = preview(file);
    root.querySelector('button[aria-label="Fonts from the catalogue"]').click();
    const picker = root.querySelector('form[role="dialog"]');
    expect(picker.elements.like.value).toBe('Lilita One');
    expect(picker.elements.dislike.value).toBe('Cinzel Decorative');
    picker.elements.like.value = 'Luckiest Guy';
    picker.elements.dislike.value = 'None';
    picker.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(Array.from(root.querySelectorAll('.fchip'), (chip) => chip.textContent.trim())).toEqual(['Luckiest Guy']);
  },
);

it.each(['Escape', 'Cancel', 'Add to chat'])('returns focus to Fonts after %s', (action) => {
  const iframe = document.createElement('iframe');
  document.body.append(iframe);
  try {
    const doc = iframe.contentDocument;
    const root = preview('NgLogo.dc.html', {}, doc);
    const launcher = () => root.querySelector('button[aria-label="Fonts from the catalogue"]');
    launcher().focus();
    launcher().click();
    const picker = root.querySelector('form[role="dialog"]');
    expect(doc.activeElement).toBe(picker.elements.like);
    if (action === 'Escape') {
      picker.elements.like.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else if (action === 'Cancel') {
      picker.querySelector('button[type="button"]').click();
    } else {
      picker.dispatchEvent(new Event('submit', { cancelable: true }));
    }
    expect(doc.activeElement).toBe(launcher());
  } finally {
    iframe.remove();
  }
});

it('lets voice mode expand the logo composer inside the chat column', () => {
  const root = preview('NgLogo.dc.html');
  root.querySelector('.lg-compose button[aria-label="Voice"]').click();
  const transcript = root.querySelector('.lg-compose .ctext');
  expect(transcript?.closest('.cwrap').parentElement.style.height).toBe('auto');
  const chat = transcript.closest('.lg-compose').parentElement;
  expect(chat.querySelector('.lg-history .thread')).not.toBeNull();
  expect(chat.querySelector('.lg-foot')).toBeNull();
});

it('names the PC inputs and hides the virtual cursor and touch controls', () => {
  const root = preview('CursorPC.dc.html');
  expect(
    Array.from(root.querySelectorAll('.legend.pc [role="img"]'), (input) => input.getAttribute('aria-label')),
  ).toEqual(['W, A, S, D', 'Move mouse', 'Left click', 'Right click']);
  expect(root.querySelector('.cur, .hb, .zoom')).toBeNull();
});

it.each([
  ['V2CellarArenaLandscape', 'Sound', 'V2CellarSoundLandscape'],
  ['V2CellarArenaDesktop', 'Sound', 'V2CellarSoundDesktop'],
  ['V2CellarSoundLandscape', 'Arena', 'V2CellarArenaLandscape'],
  ['V2CellarSoundDesktop', 'Arena', 'V2CellarArenaDesktop'],
  ['V2SettingsArenaLandscape', 'Sound', 'V2CellarSoundLandscape'],
])('%s keeps its layout when switching to %s', (file, category, target) => {
  const nav = preview(file + '.dc.html').querySelector('nav[aria-label="Categories"]');
  expect(nav.querySelector(`a[aria-label="${category}"]`)?.getAttribute('href')).toBe(target + '.dc.html');
  const map = nav.querySelector('a[href="V2SceneNew.dc.html"]');
  expect(map?.getAttribute('aria-label')).toBe('Map, portrait walkthrough');
  expect(map.target).toBe('_blank');
});

it.each(['V2LokiTuning', 'V2LokiTuningLandscape', 'V2LokiTuningDesktop'])(
  'shows Arena and Sound beside Tuning on %s',
  (file) => {
    const root = preview(file + '.dc.html');
    const categories = root.querySelectorAll('nav[aria-label="Categories"] .ctile');
    expect(Array.from(categories, (tile) => tile.getAttribute('aria-label'))).toEqual(['Arena', 'Tuning', 'Sound']);
    expect(root.querySelector('nav[aria-label="Categories"] a[aria-label="Arena"]')?.getAttribute('href')).toBe(
      'V2LokiArena.dc.html',
    );
    expect(root.querySelector('[aria-label="Subcategories"]').textContent).toContain('Cheats');
    expect(root.querySelector('[aria-label="Subcategories"]').textContent).not.toContain('Sound');
    expect(root.querySelector('nav[aria-label="Tools"]')).toBeNull();
  },
);

it.each([
  ['V2SceneNew', ['Torch hall']],
  ['V2ScenePool', ['Crypt hall', 'Torch hall']],
])('%s lists only eligible scenes in the dungeon pool', (file, eligible) => {
  const root = preview(file + '.dc.html');
  const pool = root.querySelector('[aria-label="Dungeon pool"]');
  const drafts = root.querySelector('[aria-label="Draft scenes"]');
  expect(pool.querySelector('.cnt').textContent).toBe(String(eligible.length));
  expect(Array.from(pool.querySelectorAll('.ab-tname'), (row) => row.textContent)).toEqual(eligible);
  expect(drafts?.textContent).toContain('Draft: door not connected');
  expect(drafts.querySelector('[aria-label*="from the pool"]')).toBeNull();
});

it('keeps controls reachable in the landscape Editor v2 panel', () => {
  const root = preview('V2SettingsArenaLandscape.dc.html');
  const body = root.querySelector('.rp .scr');
  expect(body.textContent).toContain('Save layout');
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(project, 'editor-v2.css'), 'utf8');
  document.head.append(style);
  try {
    const rules = Array.from(style.sheet.cssRules).filter(
      (rule) => rule.selectorText && body.matches(rule.selectorText),
    );
    expect(rules.some((rule) => rule.style.getPropertyValue('overflow-y') === 'auto')).toBe(true);
    expect(rules.some((rule) => rule.style.getPropertyValue('mask-image'))).toBe(false);
  } finally {
    style.remove();
  }
});

it('shows the subcategory row and an expand control in the collapsed portrait drawer', () => {
  const drawer = preview('V2NavCollapsed.dc.html').querySelector('.drawer');
  expect(drawer.querySelector('[aria-label="Subcategories"] [aria-pressed="true"]').textContent).toBe('Monsters');
  expect(drawer.querySelector('[aria-label="Expand the panel"][aria-expanded="false"]')).not.toBeNull();
  expect(drawer.querySelector('[aria-label="Breadcrumbs"], [aria-label="Search assets"]')).toBeNull();
});

it.each(['V2CellarArena', 'V2BlobsSoundLandscape', 'V2DuskArenaDesktop'])('%s composes chat in place', (file) => {
  expect(preview(file + '.dc.html').querySelector('input[aria-label="Message"]')).not.toBeNull();
});

it.each(['V2CellarArena', 'V2CellarArenaLandscape', 'V2DuskArenaDesktop'])('%s opens the full catalogue', (file) => {
  const catalogue = preview(file + '.dc.html').querySelector('a[aria-label="More from the catalogue"]');
  expect(catalogue?.getAttribute('href')).toBe('ABCatalogue.dc.html');
  expect(catalogue.target).toBe('_blank');
});

it.each([
  ['V2CellarSound', ['Floors', 'Boss floor', 'Menus']],
  ['V2BlobsSound', ['Battle', 'Match', 'Menus']],
])('%s includes each music slot in portrait', (file, slots) => {
  const albums = preview(file + '.dc.html').querySelectorAll('.drawer .ab-album');
  expect(Array.from(albums, (album) => album.getAttribute('aria-label'))).toEqual(slots);
});

// Kevin r13: a top-level Arena to pick any enemy or boss, set its stats and test it.
it.each(['V2LokiArena', 'V2LokiArenaLandscape', 'V2LokiArenaDesktop'])(
  'lets %s pick an enemy and test its stats',
  (file) => {
    const root = preview(file + '.dc.html');
    const nav = root.querySelector('nav[aria-label="Categories"]');
    expect(nav.querySelector('[aria-pressed="true"]').getAttribute('aria-label')).toBe('Arena');
    expect(root.querySelector('[aria-label="Subcategories"]').textContent).toContain('Bosses');
    expect(root.querySelector('.ab-asset[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Slime');
    for (const stat of ['Health', 'Damage', 'Speed', 'How many']) {
      expect(root.querySelector(`[role="slider"][aria-label="${stat}"]`)).not.toBeNull();
    }
    expect(Array.from(root.querySelectorAll('button'), (b) => b.textContent)).toContain('Test');
    expect(root.querySelector('nav[aria-label="Tools"]')).toBeNull();
  },
);

// Kevin r13: the Stage tab no longer fits the Blobs redesign.
it.each(['V2BlobsSound', 'V2BlobsSoundLandscape', 'V2BlobsSoundDesktop'])('has no Stage tab on %s', (file) => {
  const tiles = preview(file + '.dc.html').querySelectorAll('nav[aria-label="Categories"] .ctile');
  expect(Array.from(tiles, (tile) => tile.getAttribute('aria-label'))).toEqual(['Rules', 'Sound']);
});

// Kevin r13: Placement is not a setting, and scales are sliders, not button rows.
it.each([
  ['V2SettingsArena', ['Quick spawn']],
  ['V2SettingsArenaLandscape', ['Quick spawn']],
  ['V2SettingsMap', ['Floor shown', 'Scenes']],
  ['V2SceneSettings', ['How often']],
])('%s shows its scales as sliders', (file, scales) => {
  const root = preview(file + '.dc.html');
  expect(root.textContent).not.toContain('Placement');
  for (const name of scales) {
    expect(root.querySelector(`[role="slider"][aria-label="${name}"]`)).not.toBeNull();
    expect(root.querySelector(`.seg[aria-label="${name}"]`)).toBeNull();
  }
});

// Kevin r13: once dragged off its card the item has no card behind it, and a monster with an idle animation plays it.
it('drops the card behind a dragged item and plays the monster idle', () => {
  const css = readFileSync(resolve(project, 'editor-v2.css'), 'utf8');
  const held = css.match(/\.ev \.held\{([^}]*)\}/)[1];
  expect(held).not.toMatch(/background|box-shadow|border-radius/);
  expect(css).toMatch(/\.ev \.idle\{[^}]*animation:/);
  const root = preview('V2PlaceDrag.dc.html');
  expect(root.querySelector('.held img').classList.contains('idle')).toBe(true);
  expect(preview('V2SceneCrypt.dc.html').querySelector('.held img').classList.contains('idle')).toBe(false);
});
