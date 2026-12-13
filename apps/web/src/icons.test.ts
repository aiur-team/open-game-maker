import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import ts from 'typescript';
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

it('centres the New Game castle drawing in its view box', async () => {
  const { info } = await sharp(Buffer.from(ICONS['ng-castle']!)).trim().toBuffer({ resolveWithObject: true });
  const centerY = info.height / 2 - info.trimOffsetTop!;
  expect(Math.abs(centerY - 128)).toBeLessThanOrEqual(1);
});

it('keeps one thin line pencil in the icon set', () => {
  const pencilNames = Object.keys(ICONS).filter((name) => /pencil|sketch|^edit|^ng-rpg$/i.test(name));
  expect(pencilNames).toEqual(['edit']);
  expect(ICONS.edit).toBe(
    '<svg viewBox="-8 8 256 256" fill="currentColor" aria-hidden="true">' +
      '<g fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="m48 176-8 40 40-8L200 88l-32-32Z"/><path d="m144 80 32 32"/></g></svg>',
  );
});

function isPencilLabel(attribute: ts.JsxAttributeLike): boolean {
  if (!ts.isJsxAttribute(attribute) || !ts.isIdentifier(attribute.name) || attribute.name.text !== 'aria-label') {
    return false;
  }
  const value = attribute.initializer;
  const label = value && ts.isJsxExpression(value) ? value.expression : value;
  if (!label) return false;
  if (ts.isTemplateExpression(label)) return label.head.text === 'Add note for ';
  return ts.isStringLiteralLike(label) && /^(?:Edit|Game editor|Type it|Add note for .+)$/u.test(label.text);
}

function findSvg(node: ts.Node): true | undefined {
  if (ts.isJsxOpeningLikeElement(node) && ts.isIdentifier(node.tagName) && node.tagName.text === 'svg') return true;
  return ts.forEachChild(node, findSvg);
}

function hasInlinePencil(source: string): boolean {
  if (!source.includes('<svg') || !source.includes('aria-label')) return false;

  function visit(node: ts.Node): true | undefined {
    const tag = ts.isJsxElement(node) ? node.openingElement : node;
    if (ts.isJsxOpeningLikeElement(tag) && tag.attributes.properties.some(isPencilLabel)) {
      if (ts.forEachChild(node, findSvg)) return true;
    }
    return ts.forEachChild(node, visit);
  }

  return visit(ts.createSourceFile('source.tsx', source, ts.ScriptTarget.Latest)) === true;
}

it.each([
  '<GlassButton aria-label="Edit" onClick={() => edit()}><svg /></GlassButton>',
  '<GlassButton aria-label={"Edit"}><span className="icon"><svg /></span></GlassButton>',
  '<GlassOrb aria-label={`Add note for ${cell.label}`}><svg /></GlassOrb>',
])('detects inline SVGs in pencil controls: %s', (source) => {
  expect(hasInlinePencil(source)).toBe(true);
});

it('keeps retired pencil drawings, Unicode substitutes, and inline pencil SVGs out of app source', () => {
  const legacyPencil =
    /[\u270e-\u2710\u{1f589}]|221\.66,90\.34,192,120|M14\.5 4 20 9\.5 9\.5 20H4|<Icon\s+name=["'](?:pencil|sketch|ng-rpg)["']/u;
  const src = resolve(process.cwd(), 'src');
  const files = readdirSync(src, { recursive: true, withFileTypes: true });
  const violations: string[] = [];
  for (const file of files) {
    if (!file.isFile() || !/\.(?:tsx?|css|svg)$/.test(file.name) || /\.test\./.test(file.name)) continue;
    const path = `${file.parentPath}/${file.name}`;
    const source = readFileSync(path, 'utf8');
    if (legacyPencil.test(source) || (path.endsWith('.tsx') && hasInlinePencil(source))) violations.push(path);
  }
  expect(violations).toEqual([]);
});
