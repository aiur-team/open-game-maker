// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

const project = resolve('docs/design/ux-canvas/project');
const runtime = readFileSync(resolve(project, 'support.js'), 'utf8');

function preview(file, props = {}) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(readFileSync(resolve(project, file), 'utf8'), 'text/html');
  const script = doc.querySelector('[data-dc-script]');
  const spec = JSON.parse(script.getAttribute('data-props'));
  for (const [name, value] of Object.entries(props)) {
    spec[name].default = value;
  }
  script.setAttribute('data-props', JSON.stringify(spec));
  const location = new URL(file, 'https://preview.test/project/');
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
  expect(root.textContent).toContain('dot-chase-1.4.0-minui-personal.zip');
  expect(root.querySelector('.gd .pic svg text')?.textContent).toBe('Tools');
  expect(root.textContent).toContain('Open Tools → OGM');
});

it('keeps Credits a placeholder in the More preview', () => {
  const root = preview('ExportMore.dc.html');
  expect(Array.from(root.querySelectorAll('button:disabled'), (button) => button.textContent.trim())).toContain(
    'Credits',
  );
});

it('links only the save slot represented by the history preview', () => {
  const root = preview('Saves.dc.html');
  const links = root.querySelectorAll('.sv .open[href]');
  expect(Array.from(links, (link) => link.getAttribute('aria-label'))).toEqual(['Open Slot 1']);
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
