import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

import { ICONS } from './icons';

it('keeps every icon a Phosphor 256 grid SVG drawn in currentColor', () => {
  for (const [name, svg] of Object.entries(ICONS)) {
    expect(svg, name).toMatch(/^<svg viewBox="-?\d+ -?\d+ 256 256" fill="currentColor" aria-hidden="true">.+<\/svg>$/s);
  }
  expect(Object.keys(ICONS)).toEqual(expect.arrayContaining(['bug', 'close', 'soundOn', 'soundOff']));
});

it('keeps the retired hammer icon out of the menu icon set', () => {
  expect(ICONS).not.toHaveProperty('hammer');
});

it('keeps one thin line pencil in the icon set', () => {
  const pencilNames = Object.keys(ICONS).filter((name) => /pencil|sketch|^edit/i.test(name));
  expect(pencilNames).toEqual(['edit']);
  expect(ICONS.edit).toContain('stroke-width="16"');
  expect(ICONS.edit).toContain('<path d="m48 176-8 40 40-8L200 88l-32-32Z"/>');
});

it('keeps retired pencil drawings, Unicode substitutes, and inline Edit SVGs out of app source', () => {
  const legacyPencil =
    /[\u270e-\u2710\u{1f589}]|221\.66,90\.34,192,120|M14\.5 4 20 9\.5 9\.5 20H4|<Icon\s+name=["'](?:pencil|sketch|ng-rpg)["']/u;
  const inlineEdit = /aria-label=["'](?:Edit|Game editor)["'][^>]*>\s*<svg\b/u;
  const src = resolve(process.cwd(), 'src');
  const files = readdirSync(src, { recursive: true, withFileTypes: true });
  const violations: string[] = [];
  for (const file of files) {
    if (!file.isFile() || !/\.(?:tsx?|css|svg)$/.test(file.name) || /\.test\./.test(file.name)) continue;
    const path = `${file.parentPath}/${file.name}`;
    const source = readFileSync(path, 'utf8');
    if (legacyPencil.test(source) || inlineEdit.test(source)) violations.push(path);
  }
  expect(violations).toEqual([]);
});
