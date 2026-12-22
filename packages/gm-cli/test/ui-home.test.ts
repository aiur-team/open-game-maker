import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { greyBox, pictureSize, publicText, sha256 } from '../../../scripts/design/public-copy.mjs';
import { addDesign, approve, isApproved, problems, readDesign } from '../../../scripts/design/ui-home.mjs';

const repo = resolve(import.meta.dirname, '../../..');
let root: string;

/** A picture nobody listed as ours: a grey box without its note, as any bought PNG would lack it. */
const paidPicture = () => {
  const grey = greyBox([40, 30]);
  return Buffer.from(grey.toString('latin1').replace('grey box', 'pack art'), 'latin1');
};
const page = (picture: Buffer, extra = '') => `<img src="data:image/png;base64,${picture.toString('base64')}">${extra}`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ui-home-'));
  mkdirSync(join(root, 'prototypes/ui'), { recursive: true });
  writeFileSync(join(root, 'prototypes/ui/own-pictures.json'), '{}');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('every design in the repository is complete, versioned and holds no picture that is not ours', () => {
  expect(problems(repo)).toEqual([]);
});

test('an unlisted picture becomes a grey box of the same size, and a listed one stays', () => {
  const picture = paidPicture();
  const greyed = publicText(page(picture), new Set());
  const bytes = Buffer.from(/base64,([^"]+)/.exec(greyed.text)?.[1] ?? '', 'base64');
  expect(greyed.grey).toBe(1);
  expect(bytes.equals(picture)).toBe(false);
  expect(pictureSize(bytes)).toEqual([40, 30]);
  expect(publicText(greyed.text, new Set())).toEqual({ text: greyed.text, grey: 0 });
  expect(publicText(page(picture), new Set([sha256(picture)])).grey).toBe(0);
});

test('a private address never reaches the repository', () => {
  const { text } = publicText('https://box.tail12345.ts.net:8444/live/ /home/someone/x', new Set());
  expect(text).toBe('https://tailnet-host.invalid:8444/live/ $HOME/x');
});

test('a changed design loses its approval until Kevin approves the new version', () => {
  const given = { title: 'Menu', source: { url: 'https://claude.ai/artifact/x' }, date: '2026-12-22' };
  const first = addDesign('menu', { html: '<p>one</p>', ...given }, root).design;
  const approval = { version: first.version, words: 'yes', url: 'https://example.com', date: '2026-12-22' };
  writeFileSync(join(root, 'prototypes/ui/menu/design.json'), JSON.stringify({ ...first, approval }));
  expect(isApproved(readDesign('menu', root))).toBe(true);
  expect(addDesign('menu', { html: '<p>one</p>' }, root).changed).toBe(false);
  expect(isApproved(addDesign('menu', { html: '<p>two</p>' }, root).design)).toBe(false);
});

test('hand-edited code and paid art are reported', () => {
  addDesign('menu', { html: '<p>one</p>', title: 'Menu', source: { url: 'x' }, date: '2026-12-22' }, root);
  writeFileSync(join(root, 'prototypes/ui/menu/prototype.html'), page(paidPicture()));
  expect(problems(root)).toEqual([
    'menu: the code changed, its version did not',
    "menu: prototype.html holds a picture or address that isn't public",
  ]);
});

test('an approval needs his words, and an approved design needs its stills', () => {
  addDesign('menu', { html: '<p>one</p>', title: 'Menu', source: { url: 'x' }, date: '2026-12-22' }, root);
  expect(problems(root)).toEqual([]);
  expect(() => approve('menu', { words: '', url: 'https://example.com' }, root)).toThrow("Kevin's words");
  approve('menu', { words: 'yes', url: 'https://example.com' }, root);
  expect(problems(root)).toEqual(['menu: no still stills/main-390x844.jpg', 'menu: no still stills/main-1440x900.jpg']);
});
