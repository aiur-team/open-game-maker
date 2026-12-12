// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { expect, it } from 'vitest';

const project = resolve('docs/design/ux-canvas/project');
const runtime = readFileSync(resolve(project, 'support.js'), 'utf8');

function preview(file, props = {}, connectedDoc, base = 'https://preview.test/project/') {
  const parser = new DOMParser();
  const location = new URL(file, base);
  const readPreview = (url) =>
    readFileSync(url.protocol === 'file:' ? url : resolve(project, '..', '.' + url.pathname), 'utf8');
  const parsed = parser.parseFromString(readPreview(location), 'text/html');
  const doc = connectedDoc ?? parsed;
  if (connectedDoc) {
    doc.head.replaceChildren(...parsed.head.childNodes);
    doc.body.replaceChildren(...parsed.body.childNodes);
  }
  if (location.protocol === 'file:') {
    const currentScript = doc.querySelector('script[src="./support.js"]');
    currentScript.src = new URL('support.js', location).href;
    Object.defineProperty(doc, 'currentScript', { value: currentScript });
  }
  const script = doc.querySelector('[data-dc-script]');
  const spec = JSON.parse(script.getAttribute('data-props'));
  for (const [name, value] of Object.entries(props)) {
    spec[name].default = value;
  }
  script.setAttribute('data-props', JSON.stringify(spec));
  class LocalRequest {
    open(_method, path) {
      this.url = new URL(path, location);
    }
    send() {
      this.responseText = readPreview(this.url);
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

it.each(['ExportDone', 'ExportDoneLandscape', 'ExportDoneDesktop'])(
  'resolves the launcher logo when %s is opened directly from disk',
  (file) => {
    const base = pathToFileURL(project + '/');
    const root = preview(file + '.dc.html', {}, undefined, base);
    const href = root.querySelector('.gd svg image')?.getAttribute('href');
    const logo = preview('Player.dc.html', {}, undefined, base).querySelector('img.mark');

    expect(href).toBe(logo.getAttribute('src'));
    expect(existsSync(new URL(href))).toBe(true);
  },
);

it('keeps Credits a placeholder in the More preview', () => {
  const root = preview('GameMore.dc.html');
  expect(Array.from(root.querySelectorAll('button:disabled'), (button) => button.textContent.trim())).toContain(
    'Credits',
  );
});

it('links only the save slot represented by the history preview', () => {
  const root = preview('Saves.dc.html');
  const links = root.querySelectorAll('.sv .open[href]');
  expect(Array.from(links, (link) => link.getAttribute('aria-label'))).toEqual(['Open Slot 1']);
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

it.each(['ActivityBuildOrder', 'ActivityBuildOrderDesktop'])(
  'distinguishes cleared and blocking dependencies in %s',
  (file) => {
    const root = preview(file + '.dc.html');
    const cards = Array.from(root.querySelectorAll('.bo-graph a, .bo-map > a'));
    const labelFor = (name) =>
      cards.find((card) => card.querySelector('.t').textContent === name)?.getAttribute('aria-label');
    const [clearedLine, blockingLine] = root.querySelectorAll('.links path[stroke]');

    expect(labelFor('First half playable')).toEqual(expect.stringContaining('After Hero base bodies'));
    expect(labelFor('Cave entrance')).toEqual(expect.stringContaining('Waits on First half playable'));
    expect(clearedLine.hasAttribute('stroke-dasharray')).toBe(false);
    expect(blockingLine.hasAttribute('stroke-dasharray')).toBe(true);
  },
);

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
